// ADR-0167: reading a campaign name against the Team's rules. Run: node --test camp-rules.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readName, judge } from './src/crm/camp-rules.ts'

const p = (id, kind, required = true, value = '') => ({ id, kind, value, required })
const vit = { id: 'vit', name: 'Camp VIT', platforms: ['google', 'facebook'], pieces: [p('1', 'code'), p('2', 'word', true, 'VIT'), p('3', 'product'), p('4', 'date'), p('5', 'tag', false)] }
const tst = { id: 'test', name: 'Camp Test', platforms: ['google', 'facebook'], pieces: [p('1', 'code'), p('2', 'product'), p('3', 'word', true, 'TEST'), p('4', 'tag'), p('5', 'date')] }
const codes = new Set(['KHOA01', 'SON04', 'TU LT'])
const read = (name, rule = vit, known = false) => readName(name, rule, codes, known)
const product = r => r.parts.find(x => x.piece.kind === 'product').text

test('a right name, with or without spaces and with or without the optional tag', () => {
  for (const n of ['KHOA01 - VIT - AIR FILTER - 13/12 - K3', 'khoa01-vit-AIR FILTER-13/12', 'KHOA01- VIT-AIR FILTER-5.12.2026-K3', 'TU  LT - VIT - AIR FILTER - 1/12']) assert.equal(read(n).ok, true, n)
})
test('a product keeps its own dashes', () => {
  assert.equal(product(read('KHOA01-VIT-ANTI-RUST PAINT-9/12-SG1')), 'ANTI-RUST PAINT')
  assert.equal(product(read('KHOA01 - VIT - ANTI - RUST - 9/12')), 'ANTI - RUST')
})
test('the last tag takes the rest of the name', () => {
  const r = read('KHOA01-VIT-X-13.11-EDU110 - Khói 01 - Thuốc 03')
  assert.equal(r.ok, true)
  assert.equal(r.parts.at(-1).text, 'EDU110 - Khói 01 - Thuốc 03')
})
test('the copy suffix Facebook adds is not the writer\'s mistake', () => {
  assert.equal(read('SON04 - KEO - TEST - ST1 - 8/12 - Bản sao 4', tst).ok, true)
  assert.equal(read('KHOA01-VIT-X-8/12 – Bản sao').ok, true)
})
test('each mistake is named', () => {
  for (const [n, why] of [
    ['KHOA1 - VIT - X - 8/12', 'Mã “KHOA1” không có trên ERP'], ['Bài viết: Mẹo vặt', 'Không bắt đầu bằng mã Ads'],
    ['KHOA01-AUTOCAD 2026-05/12', 'Thiếu chữ VIT'], ['KHOA01-VIT-X-AUTH', 'Thiếu ngày'], ['KHOA01-VIT-X-31/13', 'Thiếu ngày'],
    ['KHOA01-VIT-X-ST1 14/12 MR09', 'Ngày chưa tách riêng bằng dấu -'], ['KHOA01-VIT-8/12', 'Thiếu sản phẩm'],
  ]) assert.equal(read(n).why, why, n)
  assert.equal(read('SON04 - TEST - XE ĐIỆN - 9/12 - ST1', tst).why, 'Chữ TEST sai chỗ')
  assert.equal(read('SON04 - KEO - TEST - ST1 - 8/12 - abc', tst).why, 'Thừa “abc” ở cuối')
})
test('a code CRM already recognises counts as right; without the code list only that is trusted', () => {
  assert.equal(read('KHOA1 - VIT - X - 8/12', vit, true).ok, true)
  assert.equal(readName('GHOST - VIT - X - 8/12', vit, null, false).ok, true)
})
test('each campaign is counted once: the rule it passes, else the nearest one', () => {
  const camps = [['KHOA01 - VIT - A - 8/12', 'google'], ['SON04 - B - TEST - ST1 - 8/12', 'google'], ['SON04 - B - TEST - 8/12', 'facebook'], ['KHOA01 - C - 8/12', 'google']]
    .map(([name, platform], i) => ({ id: String(i), name, platform, person: null, spend: 1, currency: 'VND' }))
  const got = judge(camps, [vit, tst], codes)
  assert.deepEqual([...got].map(([id, v]) => [id, v.map(x => [x.camp.id, x.read.ok])]), [['vit', [['0', true], ['3', false]]], ['test', [['1', true], ['2', false]]]])
  assert.equal(judge(camps, [{ ...vit, platforms: ['google'] }], codes).get('vit').length, 3)
})
test('a short unfinished rule does not take the campaigns of the rule they are written for', () => {
  const short = { id: 'new', name: 'Rule mới', platforms: ['google'], pieces: [p('1', 'code'), p('2', 'product'), p('3', 'word', true, 'ANH')] }
  const camps = [{ id: 'a', name: 'KHOA01-VIT-AIR FILTER', platform: 'google', person: null, spend: 1, currency: 'VND' }]
  for (const rules of [[vit, short], [short, vit]]) assert.equal(judge(camps, rules, codes).get('vit').length, 1)
})
test('a long name is read quickly', () => {
  const t = performance.now(); read(Array(60).fill('A').join('-')); assert.ok(performance.now() - t < 100)
})
