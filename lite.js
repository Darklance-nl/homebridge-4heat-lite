'use strict';
// 4HEAT Lite "2WC" protocol (source: pafernanr/homeassistant-4heatlite, docs/SENSORS.md).
// Compact JSON without spaces, otherwise the module answers with ["ERR","1","1"].
const STATES = { 0: 'Off', 1: 'Check-up', 2: 'Ignition', 3: 'Stabilisation', 4: 'Ignition retry', 5: 'On', 6: 'Modulation',
  7: 'Extinguishing', 8: 'Safety', 9: 'Blocked', 10: 'Ignition recovery', 11: 'Standby', 13: 'On (M)',
  30: 'Ignition', 31: 'Ignition', 32: 'Ignition', 33: 'Ignition', 34: 'Ignition' };
const ERRORS = { 0: 'None', 1: 'Safety thermostat HV1', 2: 'Pressure switch HV2', 3: 'Exhaust temperature dropping, often out of pellets',
  4: 'Water too hot', 5: 'Exhaust too hot', 7: 'Encoder: no signal', 8: 'Encoder: regulation failed',
  9: 'Boiler pressure low', 10: 'Boiler pressure high', 11: 'Clock reset (power cut)', 12: 'Ignition failed',
  13: 'Ignition failed', 14: 'Ignition failed', 15: 'Power supply lost', 16: 'Ignition failed',
  17: 'Ignition failed', 18: 'Power supply lost', 44: 'Door error' };

const q = (hex) => `["2WC","1","${hex}"]`;
// A reply can be one record or a whole cache: ["2WC","1","rec1","rec2",...]
const recordsOf = (resp) => {
  const m = /^\s*\[\s*"2WC"\s*,\s*"1"\s*((?:,\s*"[0-9a-fA-F]*"\s*)*)\]/.exec(resp || '');
  if (!m) return [];
  return [...m[1].matchAll(/"([0-9a-fA-F]*)"/g)].map((x) => x[1].toLowerCase()).filter(Boolean);
};
// Reply to ["2WL","0"]: all records at once, ["2WL","<count>","rec1","rec2",...]. Truncated or invalid: null.
const allRecordsOf = (resp) => {
  const m = /^\s*\["2WL","\d+"((?:,"[0-9a-fA-F]*")+)\]\s*$/.exec(resp || '');
  return m ? [...m[1].matchAll(/"([0-9a-fA-F]*)"/g)].map((x) => x[1].toLowerCase()).filter(Boolean) : null;
};
// Setpoint record: <reg 3 bytes><value 2><min 0x0064 2><max 0x0190 2>...
function findSetpoints(recs) {
  return recs.filter((h) => h.length >= 18 && h.startsWith('12') && h.substr(10, 4) === '0064' && h.substr(14, 4) === '0190')
    .map((h) => ({ reg: h.slice(0, 6), value: u16(h, 3) / 10 }));
}
const hexOf = (resp) => { const m = /\["2WC","1","([0-9a-fA-F]+)"\]/.exec(resp); return m ? m[1].toLowerCase() : null; };
const byte = (h, i) => parseInt(h.substr(i * 2, 2), 16);
const u16 = (h, i) => parseInt(h.substr(i * 2, 4), 16);

function decode0310(h) {
  if (!h || h.length < 38 || byte(h, 0) !== 0x10) return null;
  // The error code on the display is byte 6 (E03 -> 03). Byte 1 is a flag, not a code: 0x20 stayed set
  // after a fault was fixed (false 'Er32') and 0x01 appeared during a normal check-up (false 'Er01').
  // Byte 1 is only used when the stove is blocked (state 8/9) without a code in byte 6.
  const b1 = byte(h, 1);
  const blocked = [8, 9].includes(byte(h, 5));
  return { error: byte(h, 6) || (blocked && b1 !== 0x20 ? b1 : 0), on: byte(h, 2) === 1, exhaust: byte(h, 4), state: byte(h, 5), room: u16(h, 10) / 10 };
}

// Exhaust register 12ffff: <reg 3 bytes><value 2, whole °C>...
function findExhaust(recs) {
  const h = recs.find((x) => x.length >= 10 && x.startsWith('12ffff'));
  return h ? u16(h, 3) : null;
}

class Lite {
  constructor(dev, { exhaust = true } = {}) { this.dev = dev; this.readExhaust = exhaust; this.lastExhaust = null; this.exhaustAt = 0; this.lastTarget = null; this.targetAt = 0; this.bulk = true; this.bulkMisses = 0; this.targetReg = process.env.TARGET_REG_HEX || '120069'; }
  // ERR 1 5 = busy (short wait); ERR 1 4 = reads temporarily refused (longer wait).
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
  // Status block only: fast enough for the check right before power on.
  async quickStatus() {
    for (let i = 0; i < 2; i++) {
      const d = decode0310(recordsOf(await this.ask('0310', 2)).find((h) => h.length === 38 && h.startsWith('10')));
      if (d) return d;
    }
    throw new Error('No status block in reply');
  }
  // Send a command. ["ERR",...] means refused: retry, then raise a real error instead of failing silently.
  async command(hex) {
    const raw = await this.ask(hex, 2);
    if (/^\s*\["ERR"/.test(raw)) throw new Error(`module refused the command: ${raw.trim().slice(0, 60)}`);
    return raw;
  }
  // Preferably everything with one request; if the module cannot do that, the separate registers.
  async status() {
    if (this.bulk) {
      const s = await this.statusAll();
      if (s) { this.bulkMisses = 0; return s; }
      if (++this.bulkMisses >= 3) this.bulk = false; // until the next restart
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
    for (let i = 0; i < 3 && !d; i++) { // sometimes a cache dump arrives instead of the status block
      raw = await this.ask('0310');
      recs = recordsOf(raw);
      setpoints = setpoints.concat(findSetpoints(recs));
      d = decode0310(recs.find((h) => h.length === 38 && h.startsWith('10')));
    }
    if (!d) throw new Error(`No status block in reply: ${String(raw).slice(0, 120)}`);
    if (setpoints.length) this.lastTarget = setpoints[0].value;
    let target = this.lastTarget, rawTarget = null;
    if (target === null || Date.now() - this.targetAt > 10 * 60 * 1000) { // target temperature: read at most every 10 min
      try {
        rawTarget = await this.ask(`03${this.targetReg}`, 3);
        const h = recordsOf(rawTarget).find((x) => x.startsWith(this.targetReg));
        if (h) { target = u16(h, 3) / 10; this.lastTarget = target; this.targetAt = Date.now(); }
      } catch (_) { /* optional */ }
    }
    const exhaust = await this.exhaust(d.exhaust);
    return { ...d, exhaust, target, setpoints, raw, rawTarget };
  }
  // On some stoves byte 4 of the status block is always 0; the value is then in 12ffff.
  // If reading fails: the previous value for at most 5 min, then null (unknown) instead of a false 0.
  async exhaust(fromStatus) {
    if (fromStatus > 0 || !this.readExhaust) return fromStatus;
    try {
      const v = findExhaust(recordsOf(await this.ask('0312ffff', 2)));
      if (v !== null) { this.lastExhaust = v; this.exhaustAt = Date.now(); return v; }
    } catch (_) { /* optional */ }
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
