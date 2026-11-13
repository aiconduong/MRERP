"""Run inside a CRM container. Read-only connectivity and credential mount assertions."""
import json
import socket
from pathlib import Path

checks={}
checks['no_meta_secret_mount']=not Path('/run/secrets/facebook-token').exists() and not Path('/run/meta/facebook-token').exists()
checks['no_docker_socket']=not Path('/var/run/docker.sock').exists()
for host,port in [('graph.facebook.com',443),('1.1.1.1',443),('host.docker.internal',8000),('host.docker.internal',8010),('host.docker.internal',4173),('host.docker.internal',2375)]:
    try:
        with socket.create_connection((host,port),timeout=2):checks[f'blocked:{host}:{port}']=False
    except OSError:checks[f'blocked:{host}:{port}']=True
print(json.dumps(checks))
if not all(checks.values()):raise SystemExit(1)
