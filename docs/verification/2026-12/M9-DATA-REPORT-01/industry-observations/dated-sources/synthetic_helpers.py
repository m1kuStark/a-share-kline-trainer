import hashlib, json
from member_export import classify as raw_classify, inspect_window as raw_window

TAXONOMY = 'TDX-ordinary-56/type2/T'
DATE_BASIS = 'provider-native-trade_date'

def page_digest(rows):
    lines=sorted(json.dumps(r, sort_keys=True, separators=(',',':'), ensure_ascii=False) for r in rows)
    return hashlib.sha256(('\n'.join(lines)).encode('utf-8')).hexdigest()

def fake_manifest(meta, rows, version='synthetic-v1'):
    def page(d,k):
        subset=lambda a:[r for r in a if (r['trade_date'],r['ts_code'])==(d,k)]
        return dict(trade_date=d,ts_code=k,nativeTradeDate=d,nativeBoard=k,sourceVersion=version,taxonomy=TAXONOMY,
                    dateBasis=DATE_BASIS,population='full_board',indexPageSha256=page_digest(subset(meta)),membersPageSha256=page_digest(subset(rows)))
    return dict(schema='ordinary-board-export/1',provider='Tushare Pro',sourceVersion=version,versionEvidence='SYNTHETIC-FIXTURE-NOT-REAL',
                pages=[page(d,k) for d,k in sorted({(r['trade_date'],r['ts_code']) for r in meta+rows})])

# For synthetic positive controls only; never use this factory to attest a real export.
_AUTO = object()
def classify(day, cat, rows, proof=_AUTO):
    return raw_classify(day,cat,rows,proof=fake_manifest(cat,rows) if proof is _AUTO else proof)

def inspect_window(days,cat,rows,proof=_AUTO):
    return raw_window(days,cat,rows,proof=fake_manifest(cat,rows) if proof is _AUTO else proof)
