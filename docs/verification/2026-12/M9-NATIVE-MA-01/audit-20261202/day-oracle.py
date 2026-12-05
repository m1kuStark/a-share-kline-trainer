"""Read public market data locally; do not archive the full inputs or private formulas.
The alternative oracle is a calculation on raw daily prices/shares, not a second terminal export.
Usage from repo root: py <this file> <TDX root> <local directory of original exports>
"""
from datetime import datetime
from decimal import Decimal
from hashlib import sha256
from pathlib import Path
from struct import Struct
import json
import re
import subprocess
import sys

ROOT = Path(sys.argv[1]); ORIGINALS = Path(sys.argv[2]); HERE = Path(__file__).resolve().parent
FROM, TO = '2024-03-01', '2024-06-28'
DAY, FLOAT = Struct('<iiiiifiI'), Struct('<f')

def f32(v):
    return FLOAT.unpack(FLOAT.pack(v))[0]

def raw(market, code):
    data = (ROOT/'vipdoc'/market/'lday'/f'{market}{code}.day').read_bytes()
    assert len(data) % DAY.size == 0
    for i in range(0,len(data),DAY.size):
        record = data[i:i+DAY.size]
        day,o,h,l,c,amount,shares,_ = DAY.unpack(record)
        date = datetime.strptime(str(day),'%Y%m%d').date().isoformat()
        yield record, dict(date=date,open=o/100,high=h/100,low=l/100,close=c/100,volume=shares,amount=amount)

def average(xs,n):
    result=[]
    for end in range(len(xs)):
        if end < n-1:
            result.append(None); continue
        total=f32(0)
        for sample in reversed(xs[end-n+1:end+1]):
            total=f32(total+f32(sample))
        result.append(f32(total/n))
    return result

def locate(directory, digest):
    """The local original keeps its own file name; locate it by content hash instead of by name."""
    for entry in sorted(Path(directory).iterdir()):
        if not entry.is_file(): continue
        data = entry.read_bytes()
        if sha256(data).hexdigest() == digest: return data
    raise FileNotFoundError(f'local original not found in {directory}: sha256 {digest}')

cases=[]
for market,code in [('sz','000725'),('sh','600036')]:
    block=[(b,r) for b,r in raw(market,code) if FROM<=r['date']<=TO]
    bars=[r for _,r in block]; dates=[r['date'] for r in bars]
    assert dates==sorted(set(dates)) and dates[0]==FROM and dates[-1]==TO
    windows=[]
    for n in (3,7):
        p=average([r['close'] for r in bars],n); q=average([r['volume']/100 for r in bars],n)
        windows.append(dict(n=n,expected=[p,[None]+q[:-1]]))
    cases.append(dict(market=market,code=code,bars=bars,windows=windows,rangeSha256=sha256(b''.join(b for b,_ in block)).hexdigest()))

pipe=subprocess.run(['node','--import','tsx',str(HERE/'day-engine.mjs')],input=json.dumps({'root':str(ROOT),'from':FROM,'to':TO,'cases':cases}),capture_output=True,encoding='utf-8')
if pipe.returncode:
    raise SystemExit(pipe.stderr or f'node exit={pipe.returncode}')
probes=json.loads(pipe.stdout)
assert len(probes)==4 and all(p['finite']>0 and p['missing']>0 for p in probes)
# Spot/overlap cross-check of raw share counts only. Never compare raw .day prices with adjusted export prices.
data=locate(ORIGINALS,'5c468427f75b03279ca19afccbb08800c83ef3fcdb038f4cb84a3a1e1e79a98c')
assert sha256(data).hexdigest()=='5c468427f75b03279ca19afccbb08800c83ef3fcdb038f4cb84a3a1e1e79a98c'
rows=[[s.strip() for s in line.split('\t')] for line in data.decode('gb18030').splitlines()]
headers=[r for r in rows if r[0]=='时间']; assert len(headers)==1 and headers[0].count('成交量')==1
vi=headers[0].index('成交量'); vols=[(r[0].replace('/','-'),Decimal(r[vi])) for r in rows if re.fullmatch(r'\d{4}/\d{2}/\d{2}',r[0])]
assert len(vols)==len(dict(vols))==420
all_bars=[r for _,r in raw('sh','600519')]; shares={r['date']:r['volume'] for r in all_bars}; assert len(shares)==len(all_bars)
missing=[d for d,v in vols if d not in shares]; different=[d for d,v in vols if d in shares and shares[d]!=v]
raw_check=dict(exportRows=len(vols),localCutoff=all_bars[-1]['date'],matching=sum(shares.get(d)==v for d,v in vols),missingDates=missing,differentDates=different,disputedDayShares=shares['2026-01-29'])
print(json.dumps(dict(qualification='real .day inputs, NOT terminal MA/parameter confirmation',probes=probes,rawVolume=raw_check),ensure_ascii=False,indent=2))
assert not different and raw_check['matching']>0 and dict(vols)['2026-01-29']==raw_check['disputedDayShares']
