'use strict';
const net = require('net');

// Register layout: <letter><5-digit id><12-digit value>
const REG_RE = /([A-Z])(\d{5})(\d{12})/g;

class FourHeat {
  constructor({ host, port = 80, timeout = 5000, log = console }) {
    this.host = host;
    this.port = port;
    this.timeout = timeout;
    this.log = log;
    this.gap = parseInt(process.env.GAP_MS || '2500', 10); // pauze tussen opdrachten
    this.queue = Promise.resolve();
  }

  // One short-lived TCP connection per command, serialised: the module
  // refuses connections when hammered.
  send(payload) {
    const run = () => this._send(payload);
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {}).then(() => new Promise((r) => setTimeout(r, this.gap)));
    return p;
  }

  _send(payload) {
    return new Promise((resolve, reject) => {
      let buf = '';
      let done = false;
      const sock = net.createConnection({ host: this.host, port: this.port });
      const finish = (err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearTimeout(idle);
        sock.end(); // netjes sluiten (FIN), de module kan slecht tegen afgebroken verbindingen
        setTimeout(() => sock.destroy(), 300).unref();
        if (err && !buf) return reject(err);
        resolve(buf);
      };
      const timer = setTimeout(() => finish(new Error('timeout')), this.timeout);
      let idle = null;
      sock.setEncoding('utf8');
      sock.on('connect', () => sock.write(payload));
      sock.on('data', (d) => {
        buf += d;
        // Response is a bracketed array; finish once brackets balance,
        // else fall back to a short idle timer.
        clearTimeout(idle);
        if (balanced(buf)) return finish();
        idle = setTimeout(() => finish(), 400);
      });
      sock.on('error', (e) => finish(e));
      sock.on('end', () => finish());
      sock.on('close', () => finish());
    });
  }

  static parse(text) {
    const regs = {};
    let m;
    REG_RE.lastIndex = 0;
    while ((m = REG_RE.exec(text)) !== null) {
      regs[m[2]] = { type: m[1], value: parseInt(m[3], 10) };
    }
    return regs;
  }

  static reg(id, value, letter = 'B') {
    return `${letter}${id}${String(Math.max(0, Math.round(value))).padStart(12, '0')}`;
  }

  async status() {
    const raw = await this.send('["SEL","0"]');
    const regs = FourHeat.parse(raw);
    if (!Object.keys(regs).length) throw new Error(`Unexpected response: ${raw.slice(0, 120)}`);
    return regs;
  }

  async powerOn() { return this.send('["SEC","1","J30253000000000001"]'); }
  async powerOff() { return this.send('["SEC","1","J30254000000000001"]'); }
  async unblock() { return this.send('["SEC","1","J30255000000000001"]'); }
  async setTarget(celsius, id = '20180') {
    return this.send(`["SEC","1","${FourHeat.reg(id, celsius)}"]`);
  }
}

function balanced(s) {
  let d = 0, seen = false;
  for (const c of s) {
    if (c === '[') { d++; seen = true; }
    else if (c === ']') d--;
  }
  return seen && d <= 0;
}

// Values of register 30001 (state)
const STATE_NAMES = {
  0: 'Uit', 3: 'Stabilisatie', 5: 'Aan', 6: 'Modulatie', 7: 'Uitdoven',
  8: 'Veiligheid', 9: 'Geblokkeerd', 10: 'Herstart ontsteking', 11: 'Standby',
  30: 'Ontsteking', 31: 'Controle', 33: 'Ontsteking',
};
const OFF_STATES = new Set([0, 7]);
const HEATING_STATES = new Set([3, 5, 6, 10, 30, 31, 32, 33]);
const BLOCK_STATES = new Set([8, 9]);

module.exports = { FourHeat, STATE_NAMES, OFF_STATES, HEATING_STATES, BLOCK_STATES };
