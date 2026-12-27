'use strict';
// 4HEAT Lite "2WC" protocol (bron: pafernanr/homeassistant-4heatlite, docs/SENSORS.md).
// Compact JSON zonder spaties, anders antwoordt de module met ["ERR","1","1"].
const STATES = { 0: 'Uit', 1: 'Check-up', 2: 'Ontsteking', 3: 'Ontsteking', 4: 'Ontsteking', 5: 'Aan', 6: 'Modulatie',
  7: 'Uitdoven', 8: 'Veiligheid', 9: 'Geblokkeerd', 10: 'Herstart ontsteking', 11: 'Standby', 13: 'Aan (M)',
  30: 'Ontsteking', 31: 'Ontsteking', 32: 'Ontsteking', 33: 'Ontsteking', 34: 'Ontsteking' };
const ERRORS = { 0: 'Geen', 1: 'Veiligheidsthermostaat HV1', 2: 'Drukschakelaar HV2', 3: 'Rookgastemperatuur daalt, vaak pellets op',
  4: 'Water te warm', 5: 'Rookgas te warm', 7: 'Encoder: geen signaal', 8: 'Encoder: regeling mislukt',
  9: 'Keteldruk laag', 10: 'Keteldruk hoog', 11: 'Klok reset (stroomuitval)', 12: 'Ontsteking mislukt',
  13: 'Ontsteking mislukt', 14: 'Ontsteking mislukt', 15: 'Spanning ontbreekt', 16: 'Ontsteking mislukt',
  17: 'Ontsteking mislukt', 18: 'Spanning ontbreekt', 44: 'Deurfout' };

const q = (hex) => `["2WC","1","${hex}"]`;
// Antwoord kan 1 record zijn, of een hele cache: ["2WC","1","rec1","rec2",...]
const recordsOf = (resp) => {
  const m = /^\s*\[\s*"2WC"\s*,\s*"1"\s*((?:,\s*"[0-9a-fA-F]*"\s*)*)\]/.exec(resp || '');
  if (!m) return [];
  return [...m[1].matchAll(/"([0-9a-fA-F]*)"/g)].map((x) => x[1].toLowerCase()).filter(Boolean);
};
// Antwoord op ["2WL","0"]: alle records in een keer, ["2WL","<aantal>","rec1","rec2",...]. Afgekapt of ongeldig: null.
const allRecordsOf = (resp) => {
  const m = /^\s*\["2WL","\d+"((?:,"[0-9a-fA-F]*")+)\]\s*$/.exec(resp || '');
  return m ? [...m[1].matchAll(/"([0-9a-fA-F]*)"/g)].map((x) => x[1].toLowerCase()).filter(Boolean) : null;
};
// Setpoint-record: <reg 3 bytes><waarde 2><min 0x0064 2><max 0x0190 2>...
function findSetpoints(recs) {
  return recs.filter((h) => h.length >= 18 && h.startsWith('12') && h.substr(10, 4) === '0064' && h.substr(14, 4) === '0190')
    .map((h) => ({ reg: h.slice(0, 6), value: u16(h, 3) / 10 }));
}
const hexOf = (resp) => { const m = /\["2WC","1","([0-9a-fA-F]+)"\]/.exec(resp); return m ? m[1].toLowerCase() : null; };
const byte = (h, i) => parseInt(h.substr(i * 2, 2), 16);
const u16 = (h, i) => parseInt(h.substr(i * 2, 4), 16);

function decode0310(h) {
  if (!h || h.length < 38 || byte(h, 0) !== 0x10) return null;
  // De foutcode van het display staat in byte 6 (E03 -> 03). Byte 1 is een vlag en geen code: 0x20 bleef staan
  // na een verholpen storing (vals 'Er32') en 0x01 verscheen tijdens een normale check-up (vals 'Er01').
  // Alleen bij een blokkade (status 8/9) zonder code in byte 6 gebruiken we byte 1 nog.
  const b1 = byte(h, 1);
  const blocked = [8, 9].includes(byte(h, 5));
  return { error: byte(h, 6) || (blocked && b1 !== 0x20 ? b1 : 0), on: byte(h, 2) === 1, exhaust: byte(h, 4), state: byte(h, 5), room: u16(h, 10) / 10 };
}

// Rookgasregister 12ffff: <reg 3 bytes><waarde 2, hele °C>...
function findExhaust(recs) {
  const h = recs.find((x) => x.length >= 10 && x.startsWith('12ffff'));
  return h ? u16(h, 3) : null;
}

class Lite {
  constructor(dev, { exhaust = true } = {}) { this.dev = dev; this.readExhaust = exhaust; this.lastExhaust = null; this.exhaustAt = 0; this.lastTarget = null; this.targetAt = 0; this.bulk = true; this.bulkMisses = 0; this.targetReg = process.env.TARGET_REG_HEX || '120069'; }
  // ERR 1 5 = bezet (kort wachten); ERR 1 4 = leesverzoeken tijdelijk geweigerd (langer wachten).
  ask(hex, tries = 4) { return this.request(q(hex), tries); }
  async request(message, tries) {
    let raw = '';
    for (let i = 0; i < tries; i++) {
      raw = await this.dev.send(message);
      const e = /^\s*\["ERR","1","([45])"\]/.exec(raw);
      if (!e) return raw;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, e[1] === '4' ? 6000 : 2000));
    }
    return raw;
  }
  ingest(raw) { const s = findSetpoints(recordsOf(raw)); if (s.length) { this.lastTarget = s[0].value; this.targetAt = Date.now(); } }
  static detect(resp) { return /"2WC"/.test(resp); }
  // Alleen het statusblok: snel genoeg voor de controle vlak voor het aanzetten.
  async quickStatus() {
    for (let i = 0; i < 2; i++) {
      const d = decode0310(recordsOf(await this.ask('0310', 2)).find((h) => h.length === 38 && h.startsWith('10')));
      if (d) return d;
    }
    throw new Error('Geen statusblok in antwoord');
  }
  // Opdracht versturen. ["ERR",...] betekent geweigerd: opnieuw proberen, daarna een echte fout in plaats van stil falen.
  async command(hex) {
    const raw = await this.ask(hex, 2);
    if (/^\s*\["ERR"/.test(raw)) throw new Error(`module weigert de opdracht: ${raw.trim().slice(0, 60)}`);
    return raw;
  }
  // Bij voorkeur alles met een verzoek; kan de module dat niet, dan de losse registers.
  async status() {
    if (this.bulk) {
      const s = await this.statusAll();
      if (s) { this.bulkMisses = 0; return s; }
      if (++this.bulkMisses >= 3) this.bulk = false; // tot de volgende herstart
    }
    return this.statusSeparate();
  }
  async statusAll() {
    const raw = await this.request('["2WL","0"]', 2);
    const recs = allRecordsOf(raw);
    const d = recs && decode0310(recs.find((h) => h.length === 38 && h.startsWith('10')));
    if (!d) return null;
    const setpoints = findSetpoints(recs);
    const t = recs.find((h) => h.startsWith(this.targetReg));
    if (t) { this.lastTarget = u16(t, 3) / 10; this.targetAt = Date.now(); }
    let exhaust = d.exhaust;
    if (this.readExhaust) {
      const v = findExhaust(recs);
      if (v !== null) { exhaust = v; this.lastExhaust = v; this.exhaustAt = Date.now(); }
    }
    return { ...d, exhaust, target: this.lastTarget, setpoints, raw, rawTarget: null };
  }
  async statusSeparate() {
    let raw, recs, d, setpoints = [];
    for (let i = 0; i < 3 && !d; i++) { // soms komt een cache-dump i.p.v. het statusblok
      raw = await this.ask('0310');
      recs = recordsOf(raw);
      setpoints = setpoints.concat(findSetpoints(recs));
      d = decode0310(recs.find((h) => h.length === 38 && h.startsWith('10')));
    }
    if (!d) throw new Error(`Geen statusblok in antwoord: ${String(raw).slice(0, 120)}`);
    if (setpoints.length) this.lastTarget = setpoints[0].value;
    let target = this.lastTarget, rawTarget = null;
    if (target === null || Date.now() - this.targetAt > 10 * 60 * 1000) { // doeltemperatuur: hooguit elke 10 min lezen
      try {
        rawTarget = await this.ask(`03${this.targetReg}`, 3);
        const h = recordsOf(rawTarget).find((x) => x.startsWith(this.targetReg));
        if (h) { target = u16(h, 3) / 10; this.lastTarget = target; this.targetAt = Date.now(); }
      } catch (_) { /* optioneel */ }
    }
    const exhaust = await this.exhaust(d.exhaust);
    return { ...d, exhaust, target, setpoints, raw, rawTarget };
  }
  // Op sommige kachels blijft byte 4 van het statusblok altijd 0; dan staat de waarde in 12ffff.
  // Mislukt het lezen, dan hooguit 5 min de vorige waarde, daarna null (onbekend) in plaats van een valse 0.
  async exhaust(fromStatus) {
    if (fromStatus > 0 || !this.readExhaust) return fromStatus;
    try {
      const v = findExhaust(recordsOf(await this.ask('0312ffff', 2)));
      if (v !== null) { this.lastExhaust = v; this.exhaustAt = Date.now(); return v; }
    } catch (_) { /* optioneel */ }
    return Date.now() - this.exhaustAt < 5 * 60 * 1000 ? this.lastExhaust : null;
  }
  powerOn() { return this.command('0504000000'); }
  powerOff() { return this.command('0505000000'); }
  async setTarget(c, min = 10, max = 40) {
    const w = (n) => Math.round(n * 10).toString(16).padStart(4, '0');
    return this.command(`05${this.targetReg}${w(c)}${w(min)}${w(max)}0001000100`);
  }
}
module.exports = { recordsOf, allRecordsOf, findSetpoints, findExhaust, Lite, decode0310, hexOf, STATES, ERRORS };
