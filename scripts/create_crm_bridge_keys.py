"""Generate session-purpose keys only; refuses to overwrite existing material."""
import argparse
import json
import os
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization

parser=argparse.ArgumentParser()
parser.add_argument('--output', required=True)
parser.add_argument('--key-id', required=True)
args=parser.parse_args()
root=Path(args.output).resolve()
if root.exists():
    raise SystemExit('Output already exists. Use a new directory for key rotation.')
os.umask(0o077)
(root/'client').mkdir(parents=True)
(root/'server').mkdir()
private=Ed25519PrivateKey.generate()
(root/'client/key.pem').write_bytes(private.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
public=private.public_key().public_bytes(serialization.Encoding.PEM,serialization.PublicFormat.SubjectPublicKeyInfo).decode()
(root/'server/public.json').write_text(json.dumps({'public_keys':{args.key_id:public}}))
(root/'client/config.json').write_text(json.dumps({'key_id':args.key_id,'private_key_path':'/run/crm-session/key.pem'}))
print('Session bridge keys generated. Private material was not printed.')
