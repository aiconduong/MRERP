"""Viewer-specific MKT display only; never change source or worker calculations."""
from copy import deepcopy
from decimal import Decimal, localcontext

POLICY = 'mkt-viewer-v1'


def project(report, ctx):
    # The claim comes from ERP's authenticated context, never request parameters.
    factor = Decimal('1') if ctx.get('mkt_sales_gross') is True else Decimal('0.9')
    result = deepcopy(report)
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
