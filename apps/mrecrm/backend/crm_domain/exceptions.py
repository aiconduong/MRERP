from rest_framework.views import exception_handler


def crm_exception_handler(exc, context):
    response = exception_handler(exc, context)
    if response is None:
        return None
    if not isinstance(response.data, dict) or 'detail' not in response.data:
        def message(value):
            if isinstance(value, dict):
                return '; '.join(f'{k}: {message(v)}' for k, v in value.items())
            if isinstance(value, list):
                return '; '.join(message(v) for v in value)
            return str(value)
        response.data = {'detail': message(response.data)}
    return response
