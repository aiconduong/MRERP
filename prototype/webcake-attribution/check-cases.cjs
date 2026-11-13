const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync(__dirname + '/cases.html', 'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
new vm.Script(script);
const scope = {};
vm.createContext(scope);
vm.runInContext(script.split('// UI')[0] + `
this.cases=cases; this.receive=receive; this.review=review;
this.snapshot=()=>JSON.stringify([...ledger]); this.record=id=>ledger.get(id);`, scope);
assert.equal(scope.cases.length, 32);
for (const c of scope.cases) {
  scope.receive(c);
  const once = scope.snapshot();
  scope.receive(c);
  assert.equal(scope.snapshot(), once, c.title + ': duplicate');
  if (c.kind === 'review') assert.equal(scope.record(c.id), undefined, c.title);
  if (c.old) assert.equal(scope.record(c.id).owner, c.owner, c.title);
}
const conflict = scope.cases[1];
assert.equal(scope.review(conflict, 'LINHTX', ''), false);
assert.equal(scope.review(conflict, 'OUTSIDE', 'reason'), false);
assert.equal(scope.review(conflict, 'LINHTX', 'Verified demo'), true);
assert.equal(scope.review(conflict, 'TRUONGEDU', 'Retry'), false);
assert.equal(scope.record(conflict.id).owner, 'LINHTX');
assert.equal(scope.review(scope.cases[24], 'LINHTX', 'Do not change old order'), false);
assert.equal(scope.record(scope.cases[24].id).owner, 'TRUONGEDU');
assert.ok(!script.includes('fetch(') && !script.includes('XMLHttpRequest'));
console.log('32 scenarios: replay, review gate, old-order protection and JS syntax passed. Mock only.');
