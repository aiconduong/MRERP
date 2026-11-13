import assert from 'node:assert/strict'
import {orderFixture,fixture,sum,unknownProduct} from './fixture.ts'
for (const state of ['partial','full','empty']) {
 const orders=orderFixture('2026-11',state), before=fixture('2026-11',state,orders)
 const moved=orders.map(o=>o.id==='102'?{...o,product:'COFFEE SHOP AT HOME'}:o)
 const after=fixture('2026-11',state,moved)
 assert.deepEqual(sum(before),sum(after))
 assert.equal(new Set(orders.map(o=>o.id)).size,orders.length)
 assert.equal(Number(sum(before).count??0),orders.length)
 assert.equal(Number(sum(before).value??0),orders.reduce((n,o)=>n+(o.amount+o.shipping)*398,0))
 for(const product of new Set(before.map(r=>r.product).filter(p=>p!==unknownProduct))) {
   assert.equal(sum(before.filter(r=>r.product===product)).ad_cost,sum(after.filter(r=>r.product===product)).ad_cost)
 }
 assert.deepEqual(after,fixture('2026-11',state,moved.map(o=>o.id==='102'?{...o,product:'COFFEE SHOP AT HOME'}:o)))
 if(state!=='empty') {
   const combo=orders.find(o=>o.id==='101')!
   assert.equal((combo.amount+combo.shipping)*398,477202)
   assert.equal(orders.filter(o=>o.id==='101').length,1)
   assert.equal(Number(sum(before.filter(r=>r.product===unknownProduct)).value),310042)
   assert.equal(after.filter(r=>r.product===unknownProduct).length,0)
 }
}
assert.equal(fixture('2026-10','full',orderFixture('2026-10','full')).filter(r=>r.date==='2026-10-31').length>0,true)
console.log('PASS: totals, unique orders, combo, shipping, reassignment, CPQC unchanged, repeat apply, empty, 31-day month')
