"""Create local-only mTLS identity. Never reads or changes any Meta token."""
import argparse
import os
from datetime import datetime,timedelta,timezone
from pathlib import Path
from cryptography import x509
from cryptography.x509.oid import NameOID,ExtendedKeyUsageOID
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import rsa

def setup(root,server_name='facebook-reader'):
    # ADR-0091: the same local CA shape serves google-ads-reader; only the server name differs.
    root=Path(root)
    if (root/'server/server.key').exists():
        print('Existing mTLS material retained'); return
    now=datetime.now(timezone.utc)
    key=rsa.generate_private_key(public_exponent=65537,key_size=3072)
    subject=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'MRERP local reader CA')])
    ca=x509.CertificateBuilder().subject_name(subject).issuer_name(subject).public_key(key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=365)).add_extension(x509.BasicConstraints(ca=True,path_length=0),critical=True).sign(key,hashes.SHA256())
    for name,usage in [('server',ExtendedKeyUsageOID.SERVER_AUTH),('client',ExtendedKeyUsageOID.CLIENT_AUTH)]:
        folder=root/name;folder.mkdir(parents=True,mode=0o700,exist_ok=True)
        leaf=rsa.generate_private_key(public_exponent=65537,key_size=3072)
        builder=x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,server_name if name=='server' else 'mrecrm')])).issuer_name(subject).public_key(leaf.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=180)).add_extension(x509.BasicConstraints(ca=False,path_length=None),critical=True).add_extension(x509.ExtendedKeyUsage([usage]),critical=True)
        if name=='server': builder=builder.add_extension(x509.SubjectAlternativeName([x509.DNSName(server_name)]),critical=False)
        cert=builder.sign(key,hashes.SHA256())
        for filename,content in [('ca.crt',ca.public_bytes(serialization.Encoding.PEM)),(name+'.crt',cert.public_bytes(serialization.Encoding.PEM)),(name+'.key',leaf.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))]:
            path=folder/filename;path.write_bytes(content);os.chmod(path,0o600)
    # CA signing key is intentionally not persisted; rotation replaces a complete local bundle.
    print('Created local reader mTLS material; no Meta token accessed')

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--directory',default='.secrets/facebook-reader-tls');parser.add_argument('--server-name',default='facebook-reader',choices=['facebook-reader','google-ads-reader'])
    args=parser.parse_args();setup(args.directory,args.server_name)
