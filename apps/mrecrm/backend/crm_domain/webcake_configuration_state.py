"""Per-credential labels and revocation; ownership and report policy stay intact."""
from rest_framework.exceptions import AuthenticationFailed


def state(row, scope):
    return row.policy.get('api_configurations', {}).get(scope, {})


def require_active(row, scope):
    if state(row, scope).get('deleted_at'):
        raise AuthenticationFailed('Cấu hình API đã bị xóa.', code='webcake_configuration_deleted')
