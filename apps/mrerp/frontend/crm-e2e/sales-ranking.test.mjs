import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rankSales } from '../src/crm/sales-ranking.ts'

test('MKT net display reorders profit from displayed revenue while cost stays unchanged', () => {
  const gross=[{key:'A',value:'100',ad_cost:'50'},{key:'B',value:'80',ad_cost:'31'}]
  const net=[{...gross[0],value:'90'},{...gross[1],value:'72'}]
  assert.deepEqual(rankSales(gross,undefined,'profit').map(r=>r.key),['A','B'])
  assert.deepEqual(rankSales(net,undefined,'profit').map(r=>r.key),['B','A'])
  assert.deepEqual(net.map(r=>r.ad_cost),gross.map(r=>r.ad_cost))
})

test('sales minus cost, negative amounts and stable ties, without mutating source', () => {
  const rows=[{key:'A',value:'1000',ad_cost:'950'},{key:'Minh',value:'900',ad_cost:'100'},{key:'loss',value:'10',ad_cost:'20'},{key:'tie',value:'150',ad_cost:'100'}]
  assert.deepEqual(rankSales(rows,undefined,'profit').map(x=>x.key),['Minh','A','tie','loss'])
  assert.equal(rows[0].key,'A')
})
test('missing cost is last; mismatched daily coverage cannot win with partial cost', () => {
  const rows=[{key:'missing',value:'99999',ad_cost:null},{key:'partial',value:'99999',ad_cost:'1'},{key:'valid',value:'100',ad_cost:'10'}]
  assert.deepEqual(rankSales(rows,[{key:'partial',value:'900',ad_cost:null}],'profit').map(x=>x.key),['valid','missing','partial'])
})
test('decimal comparison remains exact above floating point precision', () => {
  const rows=[{key:'lower',value:'9007199254740993.000001',ad_cost:'1'},{key:'higher',value:'9007199254740993.000002',ad_cost:'1'}]
  assert.deepEqual(rankSales(rows).map(x=>x.key),['higher','lower'])
})

test('a newly published higher period result moves the employee to the top', () => {
  const before=[{key:'A',value:'1000',ad_cost:'100'},{key:'B',value:'900',ad_cost:'200'}]
  assert.deepEqual(rankSales(before).map(x=>x.key),['A','B'])
  const after=before.map(x=>x.key==='B'?{...x,value:'1200'}:x)
  assert.deepEqual(rankSales(after).map(x=>x.key),['B','A'])
})

test('unverified cost coverage does not outrank a complete result', () => {
  const rows=[{key:'partial',value:'10000',ad_cost:'1'},{key:'complete',value:'100',ad_cost:'10'}]
  assert.deepEqual(rankSales(rows,[{key:'partial',value:'10000',ad_cost:'1',cost_complete:false}],'profit').map(x=>x.key),['complete','partial'])
})

test('ratio uses total cost / total sales, precise cross multiplication and stable ties', () => {
  const rows=[{key:'profit',value:'1000',ad_cost:'100'},{key:'ratio',value:'500',ad_cost:'20'},{key:'tie',value:'250',ad_cost:'10'}]
  assert.deepEqual(rankSales(rows,undefined,'ratio').map(x=>x.key),['ratio','tie','profit'])
  const large=[{key:'higher',value:'9007199254740993',ad_cost:'1.000002'},{key:'lower',value:'9007199254740993',ad_cost:'1.000001'}]
  assert.deepEqual(rankSales(large,undefined,'ratio').map(x=>x.key),['lower','higher'])
})
test('zero sales has no ratio; missing and inapplicable percentages stay last', () => {
  const rows=[{key:'missing',value:null,ad_cost:null},{key:'invalid',value:'100',ad_cost:'0',ratio_applicable:false},{key:'valid',value:'100',ad_cost:'20'},{key:'zero',value:'0',ad_cost:'0',ratio_applicable:true}]
  assert.deepEqual(rankSales(rows,undefined,'ratio').map(x=>x.key),['valid','missing','invalid','zero'])
})

test('legacy provisional flag cannot override incomplete coverage', () => {
  const rows=[{key:'A',value:'100',ad_cost:'90',cost_complete:false,ratio_applicable:false},{key:'B',value:'200',ad_cost:'40',cost_complete:false,ratio_applicable:false},{key:'missing',value:'99999',ad_cost:null}]
  const days=[{key:'B',value:null,ad_cost:'30'}]
  assert.deepEqual(rankSales(rows,days,'profit',true).map(x=>x.key),['A','B','missing'])
  assert.deepEqual(rankSales(rows,days,'ratio',true).map(x=>x.key),['A','B','missing'])
})



test('revenue orders by sales even with missing cost or unequal coverage', () => {
  const rows=[{key:'A',value:'100',ad_cost:'1'},{key:'Z',value:'1000',ad_cost:null,cost_complete:false},{key:'none',value:null},{key:'zero',value:'0'}]
  assert.deepEqual(rankSales(rows,[{key:'Z',value:'1000',ad_cost:null}],'revenue').map(x=>x.key),['Z','A','zero','none'])
})

test('default rank is revenue, not net advertising contribution', () => {
  const rows = [{key:'low',value:'90',ad_cost:'1'},{key:'high',value:'100',ad_cost:'99'},{key:'missing',value:null},{key:'zero',value:'0'}]
  assert.deepEqual(rankSales(rows).map(row => row.key), ['high','low','zero','missing'])
})
