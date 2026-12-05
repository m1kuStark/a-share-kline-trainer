"""Only this audit window. Do not extrapolate weekday rules to holidays or other years."""
from datetime import date, datetime, timedelta

FIRST, LAST = date(2026,10,16), date(2026,11,30)
SZSE_CALENDAR = 'https://investor.szse.cn/English/services/trading/calendar/index.html'
SZSE_NOTICE = 'https://www.szse.cn/www/disclosure/notice/general/t20260917_622911.html'


def exchange_window(first='20261016', last='20261130'):
    d, end = [datetime.strptime(s,'%Y%m%d').date() for s in (first, last)]
    if not FIRST <= d <= end <= LAST:
        raise ValueError('out of the independently checked SZSE window')
    # In this bounded post-National-Day interval the 2026 exchange schedule has only weekends closed.
    result=[]
    while d <= end:
        if d.weekday()<5: result.append(d.strftime('%Y%m%d'))
        d += timedelta(days=1)
    return result
