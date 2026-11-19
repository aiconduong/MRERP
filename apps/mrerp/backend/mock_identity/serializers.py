from rest_framework import serializers


class LoginRequestSerializer(serializers.Serializer):
    username = serializers.CharField()
    password = serializers.CharField(write_only=True)


class DebugPersonaSerializer(serializers.Serializer):
    username = serializers.CharField()
    label = serializers.CharField()


class DebugSwitchRequestSerializer(serializers.Serializer):
    username = serializers.CharField()


class LogoutResponseSerializer(serializers.Serializer):
    logout_url = serializers.CharField(required=False)
    detail = serializers.CharField(required=False)


class SessionResponseSerializer(serializers.Serializer):
    auth_method = serializers.CharField(required=False)
    csrf_cookie_name = serializers.CharField(required=False)
    debug_available = serializers.BooleanField(required=False)
    must_change_password = serializers.BooleanField(required=False)
    authenticated = serializers.BooleanField()
    username = serializers.CharField(required=False)
    employee_uuid = serializers.UUIDField(required=False, allow_null=True)
    employee_code = serializers.CharField(required=False, allow_null=True)
    display_name = serializers.CharField(required=False)
    rank = serializers.CharField(required=False, allow_null=True)
    capabilities = serializers.ListField(child=serializers.CharField(), required=False)
    product_entitlements = serializers.ListField(child=serializers.CharField(), required=False)
    csrf_token = serializers.CharField(required=False)
    mock_identity = serializers.BooleanField(required=False)
    debug_personas = DebugPersonaSerializer(many=True, required=False)
    can_view_as = serializers.BooleanField(required=False)
    view_as = serializers.DictField(required=False, allow_null=True)
