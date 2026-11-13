import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

test('production server serves built app, rejects API and private paths', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'mrerp-frontend-'));
  const probe = createServer();
  await new Promise(resolve => probe.listen(0,'127.0.0.1',resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  await mkdir(join(temp,'assets'));
  await writeFile(join(temp,'index.html'), '<h1>QA built app</h1>');
  await writeFile(join(temp,'assets','app.js'), 'window.qa=true');
  await writeFile(join(temp,'.env'), 'never-serve');
  const child = spawn(process.execPath,['production-server.mjs'],{env:{...process.env,PORT:String(port),FRONTEND_DIST:temp,STATIC_JD_REQUIRED:'false',STATIC_JD_ROOT:join(temp,'missing')}});
  let stderr=''; child.stderr.on('data', d => { stderr+=d });
  try {
    const base=`http://127.0.0.1:${port}`;
    let ready=false;
    for(let n=0;n<50;n++) {
      try { ready=(await fetch(base+'/healthz')).ok; if(ready) break; } catch {}
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.ok(ready,stderr);
    assert.match(await (await fetch(base+'/crm/reports')).text(),/QA built app/);
    assert.equal((await fetch(base+'/assets/app.js')).headers.get('content-type'),'text/javascript; charset=utf-8');
    assert.equal((await fetch(base+'/.env')).status,404);
    assert.equal((await fetch(base+'/api/v1/auth/session/')).status,404);
    assert.equal((await fetch(base+'/assets/missing.js')).status,404);
    assert.equal((await fetch(base+'/crm',{method:'POST'})).status,405);
  } finally {
    const ended=new Promise(resolve=>child.once('exit',resolve)); child.kill(); await ended;
    await rm(temp,{recursive:true,force:true});
  }
});
