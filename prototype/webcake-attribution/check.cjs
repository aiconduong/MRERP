const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const js=fs.readFileSync(__dirname+'/orders.js','utf8').replace(/\r\n/g,'\n');new vm.Script(js);
function setup(){const c={structuredClone};vm.createContext(c);vm.runInContext(js.split('// UI\n')[0]+`;Object.assign(this,{groups,sourceKey,receive,resolveBatch,replay,classify});this.orders=()=>orders;this.ledger=()=>[...ledger];this.history=()=>history;this.mutate=(id)=>orders.find(o=>o.id===id).version++;`,c);return c;}
let seq=0;
function request(c,g,overrides={}){return {key:g.key,ids:g.rows.map(c.sourceKey),versions:Object.fromEntries(g.rows.map(o=>[c.sourceKey(o),o.version])),owner:'LINHTX',duplicateAction:'',reason:'Đã xác minh',requestId:'test-'+(++seq),...overrides};}
let c=setup(),g=c.groups().find(g=>g.rows.length===100);
assert.equal(c.groups().length,4);assert.equal(c.orders().filter(o=>o.state==='pending').length,104);assert.equal(c.ledger().length,4);
assert.equal(new Set(g.rows.map(o=>o.ad)).size,2); // multiple ads in same campaign
assert.equal(c.groups().find(g=>g.rows[0].id==='OTHER-001').rows.length,1); // other page isolated
const old=JSON.stringify(c.ledger()),req=request(c,g),r=c.resolveBatch(req);
assert.equal(r.count,100);assert.equal(r.amount,35160000);assert.equal(c.ledger().length,104);assert.equal(c.history().length,1);
const after=JSON.stringify(c.ledger());assert.equal(c.resolveBatch(req).replayed,true);assert.equal(JSON.stringify(c.ledger()),after);assert.equal(c.replay(),0);assert.equal(JSON.stringify(c.ledger()),after);assert.equal(c.resolveBatch({...req,owner:'TRUONGEDU'}).ok,false);
assert.equal(JSON.stringify(c.ledger().slice(0,4)),old);
c=setup();g=c.groups().find(g=>g.rows.length===100);let partial=request(c,g);partial.ids=partial.ids.slice(0,99);assert.equal(c.resolveBatch(partial).count,99);assert.equal(c.groups().find(g=>g.rows[0].id==='ADS-100').rows.length,1);
c=setup();g=c.groups().find(g=>g.rows.length===100);let stale=request(c,g);c.mutate('ADS-050');assert.equal(c.resolveBatch(stale).ok,false);assert.equal(c.ledger().length,4);assert.equal(c.history().length,0);
c=setup();g=c.groups().find(g=>g.rows.length===100);const forged=request(c,g);forged.ids.push(c.sourceKey(c.orders().find(o=>o.id==='OTHER-001')));assert.equal(c.resolveBatch(forged).ok,false);assert.equal(c.ledger().length,4);
c=setup();g=c.groups().find(g=>g.flags.length===2);assert.equal(c.resolveBatch(request(c,g,{owner:'',duplicateAction:'exclude'})).ok,true);assert.equal(c.ledger().length,4);assert.equal(c.orders().find(o=>o.id==='BOTH-001').state,'excluded');
c=setup();g=c.groups().find(g=>g.flags.length===2);assert.equal(c.resolveBatch(request(c,g,{duplicateAction:'keep',owner:''})).ok,false);assert.equal(c.resolveBatch(request(c,g,{duplicateAction:'keep',owner:'TRUONGEDU'})).ok,true);assert.equal(c.ledger().length,5);
c=setup();g=c.groups().find(g=>g.rows[0].id==='DUP-001');assert.equal(c.resolveBatch(request(c,g,{duplicateAction:'exclude'})).count,2);assert.equal(c.ledger().length,4);assert.equal(c.history()[0].displayIds.length,2);
c=setup();let source=c.orders().find(o=>o.id==='AUTO-001');assert.equal(c.classify({...source,radio:'TRUONGEDU',flags:[]}).state,'pending');assert.equal(c.classify({...source,radio:'INVALID'}).state,'technical');assert.equal(c.classify({...source,ad:'bad'}).state,'technical');assert.equal(c.orders().find(o=>o.id==='AUTO-002').owner,'DATNT');
assert.equal(c.receive({...source,page:'another-page'}),true);assert.equal(c.ledger().length,5);assert.equal(c.receive({...source,page:'another-page'}),false);
c=setup();g=c.groups().find(g=>g.rows.length===100);const frozen=request(c,g);c.receive({...g.rows[0],id:'LATE-ARRIVAL'});assert.equal(c.resolveBatch(frozen).count,100);assert.equal(c.orders().find(o=>o.id==='LATE-ARRIVAL').state,'pending');
c=setup();g=c.groups().find(g=>g.rows.length===100);const changedSource=request(c,g);vm.runInContext("refs['900000000000100'].version='map-v2'",c);assert.equal(c.resolveBatch(changedSource).ok,false);assert.equal(c.ledger().length,4);
console.log('PASS: 100 orders/1 group; source separation; multi-ad campaign; partial selection; atomic stale checks; cross-group guard; compound flags; exclusion/history; replay; unchanged old orders; radio fallback; invalid evidence stays technical. MOCK ONLY.');
