"""QA-only launcher, excluded from shipped image. No network calls to Meta."""
import ssl
import server

class FakeMeta:
    def __init__(self,**kwargs):pass
    def verify_read_only(self):pass
    def pages(self,path,params):
        yield from self.get(path,params)['data']
    def get(self,path,params):
        account={'id':'act_900001','name':'QA isolated reader','currency':'USD','timezone_name':'Asia/Shanghai'}
        if path=='me/adaccounts':return {'data':[account]}
        if path=='act_900001':return account
        if path.endswith('/campaigns'):return {'data':[{'id':'101','name':'STF01 - VIT - QA','status':'ACTIVE'},{'id':'102','name':'UNKNOWN - QA','status':'PAUSED'}]}
        return {'data':[]}

server.MetaClient=FakeMeta
from configurator import start_configuration
start_configuration(server.Handler,server.TLSHTTPServer,server.revision,FakeMeta)
tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
tls.load_cert_chain('/run/tls/server.crt','/run/tls/server.key')
tls.load_verify_locations('/run/tls/ca.crt');tls.verify_mode=ssl.CERT_REQUIRED
http=server.ThreadingHTTPServer(('0.0.0.0',8443),server.Handler)
http.socket=tls.wrap_socket(http.socket,server_side=True)
http.serve_forever()
