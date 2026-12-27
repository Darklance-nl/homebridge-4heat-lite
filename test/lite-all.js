// Alles in een keer uitlezen (2WL), met het echte antwoord van een brandende Dielle Borea.
const assert = require('assert');
const { Lite, allRecordsOf } = require('../lite');
const all = '["2WL","25","1000010000050007204100c7000a0000018801","0c81013200010b060501000000d601","12ffff012e000000000100000000000000","12fff700c7000000000101000000000000","12ffe20000000000000100000000000000","12fffa0000000000000100000000000000","0e016c00060001000600000001016c0007","0e023f00060001000600000001023f0007","12fffb0000000000000100000000000000","0e016b00010001000600000001016b0007","12fff60000000000000100000000000000","12fffc0000000000000100000000000000","0e01800258000102580000000101800000","0e017d00050000000600000001017d0000","12ffdf0000000000000100000000000000","12ffde0000000000000100000000000000","","12ffd30001000000000100000000000000","12ffd80000000000000100000000000000","0e02660001000000060000000102660007","0e027e00000000000600000001027e0007","12ffe00000000000000101000000000000","12ffe80000000000000101000000000000","0e01ed00d6006401900001000101ed0000","12006900d6006401900001000100000000"]';
const single = { '["2WC","1","0310"]': '["2WC","1","1000010000050006100100c8000a0000018801"]', '["2WC","1","0312ffff"]': '["2WC","1","12ffff00fa000000000100000000000000"]', '["2WC","1","03120069"]': '["2WC","1","12006900ce006401900001000100000000"]' };
const mk = (reply) => { const sent = []; return { sent, send: async (m) => { sent.push(m); if (!m.includes('2WL')) return single[m]; const r = typeof reply === 'function' ? reply(sent) : reply; if (r instanceof Error) throw r; return r; } }; };
(async () => {
  assert.equal(allRecordsOf(all).length, 24);
  assert.equal(allRecordsOf(all.slice(0, 300)), null, 'afgekapt antwoord');
  let d = mk(all); let s = await new Lite(d).status();
  assert.deepEqual([s.state, s.error, s.room, s.target, s.exhaust, d.sent.length], [5, 0, 19.9, 21.4, 302, 1]);
  d = mk(all); s = await new Lite(d, { exhaust: false }).status(); assert.equal(s.exhaust, 0);
  // module kent 2WL niet: losse registers, en na 3 keer niet meer proberen
  d = mk('["ERR","1","1"]'); const l = new Lite(d);
  for (let i = 0; i < 5; i++) { s = await l.status(); assert.deepEqual([s.room, s.target, s.exhaust], [20, 20.6, 250]); }
  assert.equal(d.sent.filter((m) => m.includes('2WL')).length, 3);
  // half antwoord: deze ronde losse registers, daarna weer alles in een keer
  let n = 0; d = mk(() => (n++ ? all : all.slice(0, 200))); const h = new Lite(d);
  assert.equal((await h.status()).exhaust, 250); assert.equal((await h.status()).exhaust, 302); assert.equal(h.bulkMisses, 0);
  // onbereikbaar: geen extra verzoeken naar een module die het moeilijk heeft
  d = mk(new Error('timeout')); await assert.rejects(new Lite(d).status(), /timeout/); assert.equal(d.sent.length, 1);
  // storing (E03, geblokkeerd) komt ook zo door
  d = mk(all.replace('1000010000050007204100c7000a0000018801', '1020010000090306114800c100000000018801')); s = await new Lite(d).status();
  assert.deepEqual([s.state, s.error], [9, 3]);
  console.log('ALL OK');
})().catch((e) => { console.error(e); process.exit(1); });
