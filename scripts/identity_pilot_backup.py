"""Snapshot and restore drill for the fixed local pilot project only.

Never points at the debug project. Snapshots contain secrets: keep tmp/ private.
Restore drill uses distinct volumes and briefly takes over the pilot loopback ports.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import time
import os
from identity_pilot import ROOT, ENV, COMPOSE, run, wait_url

PILOT='mrerp-identity-pilot'
RESTORE='mrerp-identity-restore'
APPS=['frontend','backend','worker','beat','crm-backend','crm-worker','crm-beat','keycloak']
DATABASES=[('db','mrerp_pilot','mrerp_identity_pilot'),('crm-db','crm_pilot','mrecrm_identity_pilot'),('keycloak-db','keycloak_pilot','keycloak_pilot')]
MEDIA=['erp-media','crm-media','pilot-private']


def binary(command, *, data=None):
    return subprocess.run(command,input=data,check=True,capture_output=True).stdout


def volume_archive(project,volume,data=None):
    if project not in {PILOT,RESTORE} or volume not in MEDIA:
        raise RuntimeError('Refusing unrecognized volume')
    name=project+'_'+volume
    subprocess.run(['docker','volume','create',name],check=True,stdout=subprocess.DEVNULL)
    mode='ro' if data is None else 'rw'
    command=['docker','run','--rm','-i','-v',name+':/data:'+mode,'mrerp-identity-pilot-backend:local','tar','-C','/data']
    return binary(command+(['-cf','-','.'] if data is None else ['-xf','-']),data=data)


def snapshot():
    destination=ROOT/'tmp'/'identity-pilot'/'backups'/time.strftime('%Y%m%d-%H%M%S')
    destination.mkdir(parents=True,exist_ok=False)
    run('stop',*APPS)
    try:
        for service,user,database in DATABASES:
            (destination/(service+'.dump')).write_bytes(binary([*COMPOSE,'exec','-T',service,'pg_dump','-U',user,'-d',database,'-Fc']))
        for volume in MEDIA:
            (destination/(volume+'.tar')).write_bytes(volume_archive(PILOT,volume))
        (destination/'pilot.env').write_bytes(ENV.read_bytes())
        manifest={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in destination.iterdir() if p.is_file()}
        (destination/'manifest.json').write_text(json.dumps(manifest,indent=2))
    finally:
        run('up','-d',*APPS)
    print('Private pilot snapshot:',destination)
    return destination


def restore_drill(source):
    source=source.resolve()
    allowed=(ROOT/'tmp'/'identity-pilot'/'backups').resolve()
    if not source.is_relative_to(allowed): raise RuntimeError('Only pilot snapshots are accepted')
    manifest=json.loads((source/'manifest.json').read_text())
    for name,digest in manifest.items():
        if Path(name).name!=name or hashlib.sha256((source/name).read_bytes()).hexdigest()!=digest:
            raise RuntimeError('Snapshot integrity check failed')
    config=json.loads(binary(['docker','compose','--env-file',str(source/'pilot.env'),'-p',PILOT,'-f',str(ROOT/'compose.identity-pilot.yaml'),'config','--format','json']))
    config['name']=RESTORE
    for key,spec in config['volumes'].items(): spec['name']=RESTORE+'_'+key
    for key,spec in config['networks'].items(): spec['name']=RESTORE+'_'+key
    for key,spec in config['services'].items():
        if 'build' in spec:
            spec['image']=spec.get('image') or PILOT+'-'+key
            spec.pop('build')
    private_config=source/'restore-compose.json'
    private_config.write_text(json.dumps(config))
    command=['docker','compose','-p',RESTORE,'-f',str(private_config)]
    def restore(*args): subprocess.run([*command,*args],check=True,cwd=ROOT)
    run('stop',*APPS)
    try:
        restore('stop')
        restore('up','-d','--wait','db','crm-db','keycloak-db','redis','crm-redis')
        for service,user,database in DATABASES:
            binary([*command,'exec','-T',service,'pg_restore','-U',user,'-d',database,'--clean','--if-exists','--exit-on-error'],data=(source/(service+'.dump')).read_bytes())
        for volume in MEDIA: volume_archive(RESTORE,volume,(source/(volume+'.tar')).read_bytes())
        restore('run','--rm','backend','python','manage.py','migrate','--noinput')
        restore('run','--rm','crm-backend','python','manage.py','migrate','--noinput')
        restore('up','-d',*APPS)
        wait_url('http://127.0.0.1:8083/realms/mrerp-pilot/.well-known/openid-configuration')
        wait_url('http://127.0.0.1:4193/api/v1/auth/session/')
        subprocess.run(['node',str(ROOT/'scripts/identity-browser-check.mjs')],check=True,cwd=ROOT,env={**os.environ,'RESTORE_VERIFY':'1'})
        # The browser checker authenticates against restored Keycloak, then checks ERP/CRM and file download.
        (source/'restore-result.json').write_text(json.dumps({'status':'passed','project':RESTORE,'time':time.strftime('%Y-%m-%dT%H:%M:%S'),'databases':[d[2] for d in DATABASES],'media':MEDIA},indent=2))
        print('Restore drill passed: fresh login, rights and protected file verified.')
    finally:
        restore('stop')
        run('up','-d',*APPS)
        wait_url('http://127.0.0.1:8083/realms/mrerp-pilot/.well-known/openid-configuration')
        wait_url('http://127.0.0.1:4193/api/v1/auth/session/')


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['snapshot','restore-drill'])
    parser.add_argument('--snapshot',type=Path)
    args=parser.parse_args()
    if args.action=='snapshot': snapshot()
    else: restore_drill(args.snapshot or snapshot())
