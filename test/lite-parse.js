const {recordsOf,findSetpoints,findExhaust,decode0310,Lite}=require('../lite');const assert=require('assert');
const dump='["2WC","1","0e027e00000000000600000001027e0007","12ffe00000000000000101000000000000","12ffe80000000000000101000000000000","0e01ed00cd006401900001000101ed0000","12006900cd006401900001000100000000"]';
const r=recordsOf(dump);assert.equal(r.length,5);
assert.deepEqual(findSetpoints(r),[{reg:'120069',value:20.5}]);
const st='["2WC","1","1000010000000007004200c600000000028801"]';
const d=decode0310(recordsOf(st)[0]);assert.equal(d.room,19.8);assert.equal(d.state,0);assert.equal(d.exhaust,0);
assert.deepEqual(recordsOf('["2WC","1",""]'),[]);assert.deepEqual(recordsOf('["ERR","1","4"]'),[]);
// echt antwoord bij E03 op het display: byte 1 = 0x20, byte 6 = 3
const e03=decode0310('1020010000090306114800c100000000018801');assert.equal(e03.error,3);assert.equal(e03.state,9);assert.equal(e03.room,19.3);
assert.equal(decode0310('1001010000010000000000c600000000018801').error,0,'vlag 0x01 tijdens check-up is geen Er01');
assert.equal(decode0310('1020010000000006114800c100000000018801').error,0,'vlag 0x20 zonder code is geen Er32');
(async()=>{
  const n=(resp)=>{let i=0;const d={sent:0,send:async()=>{d.sent++;return resp[Math.min(i++,resp.length-1)];}};return d;};
  let d=n(['["ERR","1","5"]','["2WC","1","OK"]']);await new Lite(d).powerOn();assert.equal(d.sent,2,'bezet: opnieuw');
  d=n(['["ERR","1","5"]']);await assert.rejects(new Lite(d).powerOn(),/weigert/);
  d=n(['["ERR","1","1"]']);await assert.rejects(new Lite(d).setTarget(20),/weigert/);
  console.log('COMMAND OK');
})().catch((e)=>{console.error(e);process.exit(1);});
// echte antwoorden van een brandende kachel: byte 4 is 0, register 12ffff geeft 250 °C
const run='["2WC","1","1000010000050006100100c8000a0000018801"]',ex='["2WC","1","12ffff00fa000000000100000000000000"]';
const tg='["2WC","1","12006900ce006401900001000100000000"]';
assert.equal(findExhaust(recordsOf(ex)),250);assert.equal(findExhaust(recordsOf(run)),null);
(async()=>{
  let fail=false;const sent=[];
  const dev={send:async(m)=>{sent.push(m);if(m.includes('0312ffff')){if(fail)throw new Error('timeout');return ex;}return m.includes('0310')?run:tg;}};
  const l=new Lite(dev);let s=await l.status();assert.equal(s.exhaust,250);assert.equal(s.target,20.6);
  fail=true;s=await l.status();assert.equal(s.exhaust,250,'korte storing: vorige waarde');assert.equal(s.state,5);
  l.exhaustAt=0;s=await l.status();assert.equal(s.exhaust,null,'lang onbekend: geen valse 0');
  assert.equal(await l.exhaust(180),180);
  sent.length=0;await new Lite(dev,{exhaust:false}).status();assert.ok(!sent.some((m)=>m.includes('ffff')));
  console.log('PARSE OK');
})().catch((e)=>{console.error(e);process.exit(1);});
