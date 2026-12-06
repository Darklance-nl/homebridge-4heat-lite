const {recordsOf,findSetpoints,decode0310}=require('../lite');const assert=require('assert');
const dump='["2WC","1","0e027e00000000000600000001027e0007","12ffe00000000000000101000000000000","12ffe80000000000000101000000000000","0e01ed00cd006401900001000101ed0000","12006900cd006401900001000100000000"]';
const r=recordsOf(dump);assert.equal(r.length,5);
assert.deepEqual(findSetpoints(r),[{reg:'120069',value:20.5}]);
const st='["2WC","1","1000010000000007004200c600000000028801"]';
const d=decode0310(recordsOf(st)[0]);assert.equal(d.room,19.8);assert.equal(d.state,0);assert.equal(d.exhaust,0);
assert.deepEqual(recordsOf('["2WC","1",""]'),[]);assert.deepEqual(recordsOf('["ERR","1","4"]'),[]);
console.log('PARSE OK');
