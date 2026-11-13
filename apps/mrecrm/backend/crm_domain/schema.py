from drf_spectacular.extensions import OpenApiAuthenticationExtension
from drf_spectacular.openapi import AutoSchema


class SessionBridgeScheme(OpenApiAuthenticationExtension):
    target_class = 'crm_domain.identity.MRERPSessionBridge'
    name = 'MRERPLocalSession'

    def get_security_definition(self, auto_schema):
        return {'type': 'apiKey', 'in': 'cookie', 'name': 'sessionid', 'description': 'Shared ERP native session (ADR-0069). Mutations require X-CSRFToken; CRM verifies current ERP scope over a signed internal bridge. Read scope never grants write capabilities.'}


class CRMSchema(AutoSchema):
    def get_operation(self, *args, **kwargs):
        operation = super().get_operation(*args, **kwargs)
        if operation and self.method == 'POST' and (self.path == '/api/v1/crm/facebook/fetches/' or (self.path.startswith('/api/v1/crm/campaigns/') and ('collections' in self.path or 'resets' in self.path))):
            operation['responses']['400'] = {
                'description': 'period_closed: Chỉ cập nhật tháng hiện tại (Asia/Ho_Chi_Minh). Historical GET remains available; no role override.',
                'content': {'application/json': {'schema': {'type': 'object', 'properties': {
                    'code': {'type': 'string', 'example': 'period_closed'},
                    'detail': {'type': 'string', 'example': 'Chỉ cập nhật tháng hiện tại'}
                }}}}
            }
        return operation

    def get_operation_id(self):
        parts = self.path.strip('/').replace('{', '').replace('}', '').replace('/', '_')
        return f'{parts}_{self.method.lower()}'


class RankingSyncScheme(OpenApiAuthenticationExtension):
    target_class = 'crm_domain.ranking_sync.RankingServiceAuthentication'
    name = 'RankingSyncSignature'

    def get_security_definition(self, auto_schema):
        return {'type': 'http', 'scheme': 'bearer', 'bearerFormat': 'JWT', 'description': 'Dedicated read-only ranking signature; Ed25519, maximum 30 seconds, body/method/path bound. Production requires a one-use jti (ADR-0069).'}


class RewardsSessionScheme(SessionBridgeScheme):
    target_class = 'crm_domain.identity.RewardsSessionBridge'
    name = 'MRERPRewardsSession'


class WebcakeWebhookScheme(OpenApiAuthenticationExtension):
    target_class = 'crm_domain.webcake_test.TestWebhookAuth'
    name = 'WebcakeConnectionKey'

    def get_security_definition(self, auto_schema):
        return {'type':'http', 'scheme':'bearer', 'description':'Dedicated Webcake connection key, scoped by server configuration. Never a user login token.'}
