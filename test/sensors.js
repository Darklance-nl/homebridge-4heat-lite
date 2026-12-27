// Extra sensoren met de echte plug-in, een nagebootste module en een nagebootste Homebridge-API.
const assert = require('assert');
process.env.GAP_MS = '1';
const { convert, EXTRA_SENSORS, ExtraSensors } = require('../sensors');
const { Lite, decode0310 } = require('../lite');
const def = (k) => EXTRA_SENSORS.find((d) => d.key === k);
assert.equal(decode0310('1000010000050006100100c8000a0000018801').decimals, 1);
assert.equal(convert(def('boilerTemp'), '12fffc028a000003200100000000000000', 1), 65);
assert.equal(convert(def('externalTemp'), '12fff6ffce000003200100000000000000', 1), -5);
assert.equal(convert(def('waterPressure'), '12fffb000f0000001e0100000000000000', 1), 50);
assert.equal(convert(def('waterPressure'), '12fffb000f000000000100000000000000', 1), null, 'geen bereik');
assert.equal(convert(def('flameLight'), '12fffd0000000000640100000000000000', 1), 0.0001);
assert.equal(convert(def('flameLight'), null, 1), null);

class HapStatusError extends Error { constructor(c) { super('hap'); this.code = c; } }
const make = (sensors, replies, cached = []) => {
  const logs = []; const created = []; const removed = []; const sent = [];
  const hap = { Service: new Proxy({}, { get: (_, k) => k }), Characteristic: new Proxy({}, { get: (_, k) => k }), HapStatusError };
  const store = new Set(cached);
  const platform = { config: { sensors }, api: { hap }, log: { info: (m) => logs.push(m), warn: (m) => logs.push(m), debug() {} },
    hasAccessory: (k) => store.has(k), removeAccessory: (k) => { store.delete(k); removed.push(k); } };
  const chars = {};
  const sensorAcc = (key) => { created.push(key); const ch = { setProps() { return ch; }, onGet(f) { ch.get = f; return ch; } }; chars[key] = ch;
    const sv = { getCharacteristic: () => ch, updateCharacteristic: (_, v) => { ch.val = v; } }; return { getService: () => sv }; };
  const dev = { send: async (m) => { sent.push(m); const reg = m.slice(-6, -2); const r = replies[reg]; if (r instanceof Error) throw r; return r ?? '["2WC","1",""]'; } };
  return { x: new ExtraSensors(platform, new Lite(dev), 60000, sensorAcc), logs, created, removed, sent, chars, replies };
};
(async () => {
  let t = make({}, {}, ['sensor-airFlow']);
  await t.x.pollNext(); assert.equal(t.sent.length, 0, 'standaard uit: geen extra verkeer'); assert.deepEqual(t.removed, ['sensor-airFlow'], 'uitgezet: tegel weg');

  t = make({ flameLight: true, boilerTemp: true }, { fffd: '["2WC","1","12fffd0032000000640100000000000000"]' });
  assert.deepEqual(t.created, [], 'nog geen tegel zonder waarde');
  await t.x.pollNext(); assert.equal(t.sent.length, 1, 'een verzoek per ronde');
  assert.deepEqual(t.created, ['sensor-flameLight']); assert.equal(t.chars['sensor-flameLight'].get(), 50);
  for (let i = 0; i < 8; i++) await t.x.pollNext();
  assert.deepEqual(t.created, ['sensor-flameLight'], 'ontbrekende sensor krijgt geen tegel');
  assert.equal(t.logs.filter((l) => /Ketelwater .*geen waarde/.test(l)).length, 1);
  const n = t.sent.filter((m) => m.includes('fffc')).length; assert.equal(n, 3, 'na 3 keer niet meer lezen');
  t.x.active[0].at = Date.now() - 31 * 60000; assert.throws(() => t.chars['sensor-flameLight'].get(), HapStatusError, 'oude waarde');

  t = make({ airFlow: true }, { ffed: '["ERR","1","4"]' });
  for (let i = 0; i < 6; i++) await t.x.pollNext();
  t.replies.ffed = new Error('timeout'); await t.x.pollNext();
  t.replies.ffed = '["2WC","1","0e027e00000000000600000001027e0007","12ffed03e8000007d00100000000000000"]';
  await t.x.pollNext(); assert.equal(t.chars['sensor-airFlow'].val, 1000, 'bezet of timeout telt niet als ontbrekend');

  t = make({ airFlow: true }, {}, ['sensor-airFlow']);
  assert.throws(() => t.chars['sensor-airFlow'].get(), HapStatusError, 'na herstart eerst onbekend');
  console.log('SENSORS OK');
})().catch((e) => { console.error(e); process.exit(1); });
