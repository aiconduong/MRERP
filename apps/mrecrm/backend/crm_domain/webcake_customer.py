"""Read verified customer fields without rewriting webhook evidence."""


def customer_data(payload):
    result = dict(payload)
    fields = payload.get('fields')
    fields = fields if isinstance(fields, dict) else {}
    for key in ('full_name', 'phone_number'):
        value = payload.get(key)
        if value is None or (isinstance(value, str) and not value.strip()):
            value = fields.get(key)
        result[key] = value.strip() if isinstance(value, str) else ''
    return result


def customer_issue(payload):
    from .webcake_blacklist import normalize_phone
    data = customer_data(payload)
    if not data['full_name']:
        return 'missing_customer_name'
    try:
        normalize_phone(data['phone_number'])
    except ValueError:
        return 'invalid_customer_phone'
    return ''
