from datetime import date


def month_bounds(day):
    """First and last day of the month of `day`."""
    first = day.replace(day=1)
    nxt = first.replace(year=first.year + 1, month=1) if first.month == 12 else first.replace(month=first.month + 1)
    return first, nxt - date.resolution
