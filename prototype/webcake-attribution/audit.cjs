// Adversarial probes of the MOCK only. Does not call or import the real application.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const p=__dirname,js=fs.readFileSync(p+'/orders-v1.js','utf8'),core=js.split('// UI\n')[0];
function env(){const c={structuredClone};vm.createContext(c);vm.runInContext(core+`;this.samples=samples;this.boot=boot;this.decide=decide;this.replay=replay;this.read=()=>({orders,ledger:[...ledger]});`,c);return c;}
const out={scope:'Synthetic mock only, not production/backend verification',probes:[]};
let c=env();c.samples.push({id:'PROBE-MISMATCH',ads:'LINHTX',radio:'TRUONGEDU',amount:351600,product:'Demo',flags:[]});c.boot();
out.probes.push({case:'Mismatched owners without a prefilled flag',published:c.read().ledger.find(([id])=>id==='PROBE-MISMATCH')||null,meaning:'Mock trusts flags and does not derive conflicts from evidence.'});
c=env();c.samples.push({id:'PROBE-RADIO',ads:null,radio:'UNKNOWN-CODE',amount:351600,product:'Demo',flags:[]});c.boot();
out.probes.push({case:'Unknown radio without a prefilled flag',published:c.read().ledger.find(([id])=>id==='PROBE-RADIO')||null,meaning:'No ERP membership validation in mock.'});
c=env();c.samples.splice(0,c.samples.length,...Array.from({length:100},(_,i)=>({id:'LOAD-'+(i+1),ads:'LINHTX',radio:'TRUONGEDU',amount:351600,product:'One shared page/campaign',flags:['ads']})));c.boot();
assert.equal(c.read().orders.filter(o=>o.state==='pending').length,100);
out.probes.push({case:'100 orders from one identical source mismatch',pending:100,minimumUiActions:400,assumption:'Open + choose + enter reason + confirm per order. This is a task-step estimate, not measured human time.'});
c=env();assert.equal(c.decide('DEMO-106','ads','LINHTX','Verified'),true);assert.ok(!c.read().ledger.some(([id])=>id==='DEMO-106'));c.decide('DEMO-106','dup','exclude','Duplicate');assert.ok(!c.read().ledger.some(([id])=>id==='DEMO-106'));
out.probes.push({case:'Combined mismatch and suspected duplicate',pass:true,meaning:'Owner decision alone does not publish; exclusion never adds revenue.'});
c=env();const before=JSON.stringify(c.read().ledger);c.replay();assert.equal(JSON.stringify(c.read().ledger),before);assert.equal(c.decide('DEMO-090','ads','LINHTX','Try changing old order'),false);
out.probes.push({case:'Replay and old order protection',pass:true});
fs.writeFileSync(p+'/audit-results.json',JSON.stringify(out,null,2));
// Original audit reproduced against v1 model only; archived UI is not rebuilt.
/* const html=fs.readFileSync(p+'/index.html','utf8').replace(/\r\n/g,'\n');
const inject=`samples.splice(0,samples.length,...Array.from({length:100},(_,i)=>({id:'LOAD-'+String(i+1).padStart(3,'0'),ads:'LINHTX',radio:'TRUONGEDU',amount:351600,product:'Một nguồn bị điền sai radio',flags:['ads']})));boot();\n// UI\n`;
fs.writeFileSync(p+'/audit-100.html',html.replace('// UI\n',inject));
*/
console.log(JSON.stringify(out,null,2));
