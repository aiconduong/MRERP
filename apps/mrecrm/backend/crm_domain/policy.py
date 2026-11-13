from rest_framework.exceptions import PermissionDenied


def require_write(ctx, kind):
    if ctx.get('role') not in {'ceo', 'accountant', 'leader'}:
        raise PermissionDenied('Bạn không có quyền cập nhật dữ liệu này.')
    if ctx.get('scope_version') == 2 and (not ctx.get('teams') or (kind == 'settlements' and not ctx.get('company_scope'))):
        raise PermissionDenied('Dữ liệu chưa có phạm vi Team phù hợp.')
    if kind == "sheet_metrics" and ctx.get("role") not in {"ceo", "accountant"}:
        raise PermissionDenied("Chỉ CEO/Kế toán được đọc hoặc nhập nguồn Sheet.")
    if ctx["role"] == "ads" or (kind == "settlements" and ctx["role"] not in {"ceo", "accountant"}) or (kind == "performance" and ctx["role"] not in {"ceo", "leader"}):
        raise PermissionDenied("Bạn không có quyền cập nhật dữ liệu này.")


def scope(qs, ctx):
    if ctx.get('team_read_access') or ctx.get('scope_version') == 2:
        return qs.filter(team_uuid__in=[t['uuid'] for t in ctx['teams']])
    if ctx["role"] in {"ceo", "accountant"}:
        return qs
    ids = [t["uuid"] for t in ctx["teams"]]
    qs = qs.filter(team_uuid__in=ids)
    if ctx["role"] == "ads":
        qs = qs.filter(employee_uuid=ctx["employee_uuid"], team_uuid=ctx["team_uuid"])
    return qs


def performance_scope(qs, ctx):
    """Aggregate-only Team permission. Never use for order/cost detail or files."""
    if ctx.get('team_read_access') or ctx.get('scope_version') == 2:
        return qs.filter(team_uuid__in=[t['uuid'] for t in ctx['teams']])
    if ctx["role"] in {"ceo", "accountant"}:
        return qs
    teams = [t["uuid"] for t in ctx["teams"]]
    if ctx["role"] == "ads":
        teams = [ctx["team_uuid"]] if ctx.get("team_uuid") in teams else []
    return qs.filter(team_uuid__in=teams)


def allowed_batch(batch, ctx):
    require_write(ctx, batch.kind)
    if ctx.get('scope_version') == 2 and not set(batch.team_uuids) <= {t['uuid'] for t in ctx['teams']}:
        raise PermissionDenied('Đợt nhập ngoài phạm vi Team.')
    if ctx["role"] not in {"ceo", "accountant"}:
        if str(batch.actor_uuid) != ctx["employee_uuid"] or not set(batch.team_uuids) <= {t["uuid"] for t in ctx["teams"]}:
            raise PermissionDenied("Đợt nhập ngoài phạm vi hiện tại.")
