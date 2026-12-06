const net = require('net');
const { FourHeat } = require('../fourheat');
let state = 0, target = 60, log = [];
const pad = (n) => String(n).padStart(12, '0');
const srv = net.createServer((s) => {
  s.on('data', (d) => {
    const m = d.toString(); log.push(m);
    if (m.includes('SEL')) s.write(`["SEL","4","J30001${pad(state)}","J30002${pad(0)}","J30005${pad(123)}","J30017${pad(56)}","A20180${pad(target)}"]`);
    else if (m.includes('J30253')) { state = 5; s.write('["SEC","0"]'); }
    else if (m.includes('J30254')) { state = 0; s.write('["SEC","0"]'); }
    else if (m.includes('B20180')) { target = parseInt(m.match(/B20180(\d{12})/)[1], 10); s.write(`["SEC","1","A20180${pad(target)}"]`); }
  });
});
srv.listen(0, async () => {
  const d = new FourHeat({ host: '127.0.0.1', port: srv.address().port });
  const assert = require('assert');
  let r = await d.status();
  assert.equal(r['30017'].value, 56); assert.equal(r['30005'].value, 123); assert.equal(r['30001'].value, 0);
  await d.powerOn(); r = await d.status(); assert.equal(r['30001'].value, 5);
  await d.setTarget(72); r = await d.status(); assert.equal(r['20180'].value, 72);
  assert.ok(log.some((l) => l === '["SEC","1","B20180000000000072"]'));
  await d.powerOff(); r = await d.status(); assert.equal(r['30001'].value, 0);
  console.log('OK'); srv.close();
});
