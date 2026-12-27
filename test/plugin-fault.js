// Fault sensors and refused start during a fault (with a simulated module and Homebridge API).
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
// state 9 (blocked), error 3
const blocked = '["2WC","1","1003010000090000004500d800000000028801"]';
const srv = net.createServer((c) => c.on('data', (d) => { const m = d.toString(); sent.push(m); c.write(m === '["2WC","1","0310"]' ? blocked : m.startsWith('["2WC","1","0312') ? '["2WC","1","12006900cd006401900001000100000000"]' : '["2WC","1","OK"]'); c.end(); })).listen(18091, async () => {
  api.registerPlatform = (n, C) => { new C(log, { host: '127.0.0.1', port: 18091, pollInterval: 30 }, api); launched(); };
  require('../index.js')(api);
  await new Promise((r) => setTimeout(r, 1500));
  const get = (s, k) => named(s).getCharacteristic(k).get();
  assert.equal(get('Stove fault', 'ContactSensorState'), 1, 'fault sensor must alarm');
  assert.equal(get('Out of pellets', 'ContactSensorState'), 1, 'Er03 = out of pellets');
  assert.ok(logs.some((l) => /Stove fault: Er03/.test(l)), 'fault logged');
  const before = sent.length;
  await assert.rejects(named('TH').getCharacteristic('TargetHeatingCoolingState').set(1), (e) => e.code === -70412);
  assert.ok(!sent.slice(before).some((m) => m.includes('0504')), 'no start command sent');
  await named('TH').getCharacteristic('TargetHeatingCoolingState').set(0); // off must always be allowed
  assert.ok(sent.some((m) => m.includes('0505')), 'off command sent');
  console.log('FAULT OK'); process.exit(0);
});
