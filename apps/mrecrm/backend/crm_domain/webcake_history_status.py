"""Verified Landing status enum, limited to explicit history backfill.

Provider UI: main.f48b1d96.js / ListFormData.21e1fc13.js (12 Nov 2026).
Do not rewrite provider status to zero or invent webhook evidence.
"""

# New, submitted, shipped, delivered, packing, pending, waiting,
# waiting print, printed, received money, waiting submission to POS.
HISTORY_SUBMITTED_STATUSES = frozenset({0, 1, 2, 3, 8, 9, 11, 12, 13, 16, 17})
HISTORY_REVIEW_STATUSES = frozenset({4, 5, 6, 15})


def history_status_issue(data):
    if data.get('is_draft') is True:
        return 'draft_form'
    status = data.get('status')
    if data.get('is_draft') is not False or type(status) is not int:
        return 'unknown_source_status'
    if status in HISTORY_REVIEW_STATUSES:
        return 'source_status_review'
    if status not in HISTORY_SUBMITTED_STATUSES:
        return 'unknown_source_status'
    return None
