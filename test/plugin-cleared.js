// Test: na een verdwenen storing (vlag 0x20, geen code) mag aanzetten weer (met nagebootste module en Homebridge-API).
const net = require('net'); const assert = require('assert');
process.env.GAP_MS = '10';
const mk = (n) => { const o = { name: n, val: null, setProps() { return o; }, onGet(f) { o.get = f; return o; }, onSet(f) { o.set = f; return o; }, updateValue(v) { o.val = v; return o; } }; return o; };
const svc = () => { const cs = {}; return { getCharacteristic: (k) => cs[k] || (cs[k] = mk(k)), setCharacteristic() { return this; }, addOptionalCharacteristic() {}, updateCharacteristic(k, v) { this.getCharacteristic(k).val = v; } }; };
const svcs = {}; const named = (n) => svcs[n] || (svcs[n] = svc());
const acc = { displayName: 'x', UUID: 'u', getService: (k) => (k === 'AI' ? named('AI') : k === 'TH' ? named('TH') : null), addService: (k, name) => named(k === 'TH' ? 'TH' : name) };
let launched; const logs = []; const sent = [];
class HapStatusError extends Error { constructor(c) { super('hap'); this.code = c; } }
const api = { hap: { Service: { AccessoryInformation: 'AI', Thermostat: 'TH', TemperatureSensor: 'TS', ContactSensor: 'CS' }, Characteristic: new Proxy({}, { get: (_, k) => String(k) }), uuid: { generate: () => 'u' }, HapStatusError, HAPStatus: { NOT_ALLOWED_IN_CURRENT_STATE: -70412 } },
  on: (e, f) => { if (e === 'didFinishLaunching') launched = f; }, registerPlatformAccessories() {}, platformAccessory: function () { return acc; } };
const log = { info: (m) => logs.push(m), warn: (m) => logs.push('W ' + m), error: console.log, debug() {} };
// status 0 (uit), vlag 0x20, geen foutcode
const blocked = '["2WC","1","1020000000000000004500d800000000028801"]';
const srv = net.createServer((c) => c.on('data', (d) => { const m = d.toString(); sent.push(m); c.write(m === '["2WC","1","0310"]' ? blocked : m.startsWith('["2WC","1","0312') ? '["2WC","1","12006900cd006401900001000100000000"]' : '["2WC","1","OK"]'); c.end(); })).listen(18092, async () => {
  api.registerPlatform = (n, C) => { new C(log, { host: '127.0.0.1', port: 18092, pollInterval: 30 }, api); launched(); };
  require('../index.js')(api);
  await new Promise((r) => setTimeout(r, 1500));
  const get = (s, k) => named(s).getCharacteristic(k).get();
  assert.equal(get('Kachel storing', 'ContactSensorState'), 0, 'geen valse storing');
  assert.ok(!logs.some((l) => /Er32/.test(l)));
  await named('TH').getCharacteristic('TargetHeatingCoolingState').set(1);
  assert.ok(sent.some((m) => m.includes('0504')), 'aan-commando verstuurd');
  console.log('CLEARED OK'); process.exit(0);
});
