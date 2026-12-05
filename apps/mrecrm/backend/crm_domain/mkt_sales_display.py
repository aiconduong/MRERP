"""MKT sales display only; never change source or worker calculations."""
from copy import deepcopy
from decimal import Decimal, localcontext

POLICY = 'mkt-all-ninety-v3'  # v3 (04/12/2026): Sheet and order-based reports also show 90%
GROUPS = ('employee_uuid', 'employee_date', 'date', 'team_uuid')


def _copy_cells(report):
    """Copy only the containers project() changes: metrics and the four group lists.

    project() only sets or removes top-level keys of those cells, so a shallow copy of each
    cell leaves `report` untouched. deepcopy of a whole EDU report took ~0.2 s (23/11/2026).
    If one cell object appears twice, keep deepcopy so a shared cell is still scaled once."""
    groups = report.get('groups', {})
    cells = [report['metrics']] + [c for name in GROUPS for c in groups.get(name, [])]
    if len({id(c) for c in cells}) != len(cells):
        return deepcopy(report)
    result = dict(report)
    result['metrics'] = dict(report['metrics'])
    if 'groups' in report:
        result['groups'] = dict(groups)
        for name in GROUPS:
            if name in groups:
                result['groups'][name] = [dict(c) for c in groups[name]]
    return result


def project(report, ctx):
    # All viewers, including administrators, use the same approved projection.
    # The legacy ERP claim remains compatible but grants no gross exception.
    factor = Decimal('0.9')
    if report.get('sales_display'):
        result = deepcopy(report)
    else:
        result = _copy_cells(report)
    previous = result.get('sales_display')
    if previous:
        # Do not silently scale twice or reproject a response from another viewer.
        if previous != {'policy': POLICY, 'factor': str(factor)}:
            raise ValueError('MKT projection requires an unprojected report')
        return result
    with localcontext() as precision:
        precision.prec = 50
        cells = [result['metrics']]
        for name in ('employee_uuid', 'employee_date', 'date', 'team_uuid'):
            cells.extend(result.get('groups', {}).get(name, []))
        for cell in cells:
            if cell.get('value') is not None and factor != 1:
                cell['value'] = format(Decimal(str(cell['value'])) * factor, 'f')
            # Historical source aggregates are internal projection inputs; do
            # not expose gross sales or account details through the MKT response.
            for key in ('history_value', 'history_count', 'history_ad_cost', 'history_products', 'history_costs'):
                cell.pop(key, None)
    result['sales_display'] = {'policy': POLICY, 'factor': str(factor)}
    return result


PRODUCT_POLICY = 'product-all-ninety-v1'


def scale_value(cell, factor=Decimal('0.9')):
    if cell.get('value') is not None:
        with localcontext() as precision:
            precision.prec = 50
            cell['value'] = format(Decimal(str(cell['value'])) * factor, 'f')


def project_products(report, copy=True):
    """Tổng hợp sản phẩm: same 90% sales display as MKT for every viewer (user request 16/11/2026).

    Only displayed sales change; order counts, CPQC, stored data and order prices stay gross.
    """
    result = deepcopy(report) if copy else report
    marker = {'policy': PRODUCT_POLICY, 'factor': '0.9'}
    if result.get('sales_display'):
        if result['sales_display'] != marker:
            raise ValueError('Product projection requires an unprojected report')
        return result
    cells = [result.get('metrics') or {}, result.get('team_metrics') or {}]
    for name in ('employee_uuid', 'employee_date', 'date', 'team_uuid'):
        cells.extend(result.get('groups', {}).get(name, []))
    cells.extend(result.get('historical_sources') or [])
    for cell in cells:
        scale_value(cell)
    result['sales_display'] = marker
    return result


def ninety(value):
    """ADR-0075 (user 04/12/2026: 0.9 everywhere): one displayed sales total, as a string; None stays None."""
    if value is None:
        return None
    with localcontext() as precision:
        precision.prec = 50
        return format(Decimal(str(value)) * Decimal('0.9'), 'f')
