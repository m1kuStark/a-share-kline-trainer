"""Read only the named project archives and TDX market files. Emit evidence, never a history feed."""
import argparse
import csv
from collections import Counter
from hashlib import sha256
from io import BytesIO, StringIO
import json
from pathlib import Path
import re
from struct import iter_unpack
from zipfile import ZipFile
from datetime import datetime, timedelta, timezone
from session_window import exchange_window, SZSE_CALENDAR, SZSE_NOTICE

TARGET = ('0', '301313')
START, END = 20261016, 20261130


def one(items, label):
    rows = list(items)
    if len(rows) != 1:
        raise ValueError(f'{label}: expected one record, found {len(rows)}')
    return rows[0]


def observed_at(value):
    if not isinstance(value,str): raise ValueError('missing observation instant')
    instant=datetime.fromisoformat(value.replace('Z','+00:00'))
    if instant.utcoffset() is None: raise ValueError('observation instant must have a UTC offset')
    return instant.astimezone(timezone(timedelta(hours=8)))


def audit(workspace, tdx_root):
    hashes = {}

    def read(path, label):
        raw = path.read_bytes()
        hashes[label] = sha256(raw).hexdigest()
        return raw

    def cfg(raw):
        return [line.split('|') for line in raw.decode('gb18030').splitlines()]

    def dates(path):
        rows = [r[0] for r in iter_unpack('<8I', read(tdx_root/path, path))]
        if rows != sorted(set(rows)):
            raise ValueError(f'{path}: invalid date sequence')
        return [str(d) for d in rows if START <= d <= END]

    prior = json.loads(read(Path(__file__).resolve().parent.parent/'source.json', 'previousObservation'))
    cache = tdx_root/'T0002/hq_cache'
    cat_raw, members_raw = [read(cache/f, f) for f in ('tdxzs3.cfg','tdxhy.cfg')]
    if any(hashes[f] != prior['files'][f] for f in ('tdxzs3.cfg','tdxhy.cfg')):
        raise ValueError('catalog no longer matches the 12-01 observation; start a separate capture, do not overwrite')
    directory = [r for r in cfg(cat_raw) if len(r) >= 6]
    ordinary = [r for r in directory if r[2]=='2' and re.fullmatch(r'T[0-9]{4}',r[5])]
    if len(ordinary)!=56 or any(len({r[i] for r in ordinary})!=len(ordinary) for i in (0,1,5)) or any(not re.fullmatch(r'880[0-9]{3}',r[1]) for r in ordinary):
        raise ValueError('ordinary names, index IDs and T roots must be unique and exactly 56')
    roots = {r[5]:r for r in ordinary}
    membership = {}
    for row in cfg(members_raw):
        if len(row) < 3: continue
        key = tuple(row[:2]); root = row[2][:5]
        if key in membership and membership[key] != root:
            raise ValueError(f'conflicting current T root: {key}')
        membership[key] = root
    current_root = roots[membership[TARGET]]
    prev_target = one((r for r in prior['differencesBetweenObservations'] if r['symbol']=='sz301313'), '12-01 target')
    if (current_root[0],current_root[1]) != (prev_target['current']['name'],prev_target['current']['index']):
        raise ValueError('target does not match the 12-01 record')

    if (current_root[5],current_root[1],current_root[0]) != ('T1205','880493','软件服务') or prev_target['current']['root'] != current_root[5]:
        raise ValueError('current endpoint identity is not the documented ordinary software board')
    rank = workspace/'tdx_sector_rank/output'
    rank_csv = read(rank/'倍量阳线股票明细_日周_20261016.csv','rank_csv')
    rank_md = read(rank/'板块倍量阳线排行_日周_20261016.md','rank_md').decode('utf-8-sig')
    if any(hashes[f] != prior['files'][f] for f in ('rank_csv','rank_md')):
        raise ValueError('old rank CSV/Markdown differs from the archived observation')
    rank_rows = list(csv.DictReader(StringIO(rank_csv.decode('utf-8-sig'))))
    target_rows = [r for r in rank_rows if r['代码']=='sz301313']
    old_row = one((r for r in target_rows if (r['市场'],r['级别'])==('SZ','周线')), 'old weekly rank')
    if {(r['名称'],r['行业'],r['市场']) for r in target_rows} != {(old_row['名称'],old_row['行业'],'SZ')}:
        raise ValueError('conflicting stock membership across rank scales; cannot report a unique old endpoint')
    if any(r['名称']==old_row['名称'] and r['代码']!='sz301313' for r in rank_rows):
        raise ValueError('ambiguous stock name in representative lists; cannot use the name as a stock ID')
    links = re.findall(r'^\|\s*\d+\s*\|\s*([^|`]+?)\s*`880:(880\d{3})`\s*\|([^\n]*)',rank_md,re.M)
    identities={(n.strip(),i) for n,i,_ in links}; old_name=old_row['行业']
    if len(identities)!=56 or len({n for n,_ in identities})!=56 or len({i for _,i in identities})!=56 or '通达信 56 行业（本地 tdxhy.cfg' not in rank_md:
        raise ValueError('old rank does not establish 56 unique ordinary board names and index IDs')
    # Representative lists can establish positive sightings only. Check every ordinary board, not just the expected one.
    def has_named_stock(tail):
        columns=tail.strip().strip('|').split('|'); names=columns[-1].strip().split('、')
        return any(re.split(r'[(（]',item.strip(),maxsplit=1)[0]==old_row['名称'] for item in names)
    match = {(n.strip(),i) for n,i,examples in links if has_named_stock(examples)}
    old_time, current_time = observed_at(prior['rankGeneratedAt']), observed_at(prior['catalogObservedAt'])
    if current_time <= old_time: raise ValueError('old and new observations are not chronological')
    stamp = re.search(r'^- 生成时间：(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})',rank_md,re.M)
    if match!={(old_name,'880422')} or old_name!='文教休闲' or (prev_target['old']['name'],prev_target['old']['index']) not in match or old_row['名称']!=prev_target['name'] or not stamp or stamp[1]!=old_time.strftime('%Y-%m-%d %H:%M:%S'):
        raise ValueError('old ordinary membership, its clock or identity disagrees with its own source')

    stat_raw = read(cache/'tdxstat2.cfg','tdxstat2.cfg')
    zip_raw = read(cache/'zhb.zip', 'zhb.zip')
    with ZipFile(BytesIO(zip_raw)) as z:
        for name, raw in [('tdxzs3.cfg',cat_raw),('tdxstat2.cfg',stat_raw)]:
            if z.read(one((n for n in z.namelist() if n.lower()==name), name)) != raw:
                raise ValueError(f'{name}: loose file and archive differ; do not join these versions')
        zip_info = {'entries':len(z.infolist()), 'containsTdxhyCfg':any(Path(n).name.lower()=='tdxhy.cfg' for n in z.namelist()),
                    'checkedIdenticalToLoose':['tdxzs3.cfg','tdxstat2.cfg'],
                    'entriesNotParsed':sorted(n for n in z.namelist() if n.lower() not in ('tdxzs3.cfg','tdxstat2.cfg'))}
    stat = [r for r in cfg(stat_raw) if len(r) > 13 and r[0] in {'0','1','2'}]
    target = one((r for r in stat if tuple(r[:2])==TARGET), '11-30 statistics target')
    research = one((r for r in directory if r[1]==target[13]), 'statistics index ID')
    same_stat = [tuple(r[:2]) for r in stat if (r[2],r[13]) == (target[2],target[13])]
    if len(same_stat) != len(set(same_stat)) or target[2] != '20261130' or research[2] != '12' or not research[5].startswith('X'):
        raise ValueError('inconsistent research-index evidence')
    cross_roots = Counter(membership.get(k) for k in same_stat)
    cross = {roots[k][1]+' '+roots[k][0]:n for k,n in cross_roots.items() if k in roots}
    if sum(cross.values()) != len(same_stat):
        raise ValueError('some research rows do not match the current T catalog; do not silently discard them')

    archive = workspace/'bull-ride-quant/data/review/2026-11-16-current-universe/latest'
    manifest = json.loads(read(archive/'current_universe.manifest.json','11-16 exchange manifest'))
    raw = read(archive/'raw/sz_name_code.csv','11-16 SZSE table')
    meta = manifest['raw_tables']['sz_name_code']
    if meta['sha256'] != hashes['11-16 SZSE table']:
        raise ValueError('archived SZSE table fails its contemporaneous manifest')
    szse = one((r for r in csv.DictReader(StringIO(raw.decode('utf-8-sig'))) if r['A股代码']==TARGET[1]), 'SZSE target')
    q = read(workspace/'a-share-quant-selector/.runs/qs002-sectors-evidence.json', '10-11 selector receipt'); qs=json.loads(q)
    mid = json.loads(read(workspace/'a-share-quant-selector/docs/research/QS-003-point-in-time-H1/inputs.json','11-02 selector inputs'))
    midrow = one((r for r in mid['instruments'] if r.get('symbol')=='sz301313'), '11-02 selector target')
    # The negative result below applies to these inspected schemas, not arbitrary future inputs.
    if len(roots) != 56 or prev_target['effectiveFrom'] is not None or prev_target['publishedAt'] is not None:
        raise ValueError('the previous observations or T catalog changed; review historical provenance again')
    if TARGET[1].encode() in q or qs['membership']['sha256'] == hashes['tdxhy.cfg'] or len(qs['membership']['sha256']) != 64:
        raise ValueError('October fingerprint may now resolve this security; review the source instead of rejecting it')
    if set(midrow) != {'symbol','name','source'} or set(midrow['source']) != {'kind','sourceDate','visibleLastDate','adjustmentBaseDate','daySha256','actionFile','note'}:
        raise ValueError('11-02 row schema changed; inspect it for dated membership before reporting no data')
    if manifest['snapshot_date'] != '2026-11-16' or szse['所属行业'] != 'I 信息技术' or not meta['fetched_at'].startswith('2026-11-16T'):
        raise ValueError('changed exchange archive; revalidate the dated row and its taxonomy')
    if zip_info['containsTdxhyCfg'] or research[1] != '881376' or research[5] != 'X4304' or len(cross) < 2:
        raise ValueError('the archive or research crosswalk changed; this counterexample no longer applies')
    sessions=dates('vipdoc/sz/lday/sz399001.day'); stock_sessions=dates('vipdoc/sz/lday/sz301313.day')
    if sessions != exchange_window(str(START),str(END)) or not set(stock_sessions) <= set(sessions):
        raise ValueError('calendar reference does not cover the sample')
    m16='20261116'; pos=sessions.index(m16)
    return {'symbol':'301313.SZ', 'requiredTaxonomy':'TDX ordinary, type 2, 56 T roots',
        'rootCount':len(roots), 'recordedEndpointObservations':[{'observedAt':old_time.isoformat(), 'index':prev_target['old']['index']},
             {'observedAt':current_time.isoformat(), 'index':current_root[1]}],
        'oct11FingerprintOnly':{'membershipSHA256':qs['membership']['sha256'],'directorySHA256':qs['directory']['sha256'],
             'targetCodeInReceipt':TARGET[1].encode() in q},
        'nov02Prices':{'sourceDate':midrow['source']['sourceDate'],'sourceKeys':sorted(midrow['source']), 'rowKeys':sorted(midrow)},
        'nov16DifferentTaxonomy':{'archiveDate':manifest['snapshot_date'],'archivedAt':meta['fetched_at'], 'name':szse['A股简称'],
             'value':szse['所属行业'],'urls':meta['source_urls'],'manifestMatches':True},
        'nov30DifferentTaxonomy':{'rowDate':target[2],'index':research[1],'name':research[0],'type':research[2],'key':research[5],
             'sameResearchIndexRows':len(same_stat),'currentOrdinaryRootsOfTheseRows':cross,'zip':zip_info},
        'independentCalendarSources':[SZSE_CALENDAR,SZSE_NOTICE],
        'exchangeSessions':sessions,'targetPriceSessions':stock_sessions,'missingExampleWithNeighbors':sessions[pos-1:pos+2],
        'nativeClockFiles':{f'vipdoc/{m}/{d}':sum(f.is_file() for f in (tdx_root/'vipdoc'/m/d).iterdir())
                            for m in ('sh','sz','bj') for d in ('minline','fzline')},
        'tqLocalPythonEntryPresent':(tdx_root/'PYPlugins/user/tqcenter.py').is_file(),
        'datedOrdinaryMembershipEstablishedByParsedFields':False,
        'unparsedContentsAssessment':'not examined; no absence claim','effectiveFrom':None,'firstPublishedAt':None,'usableOnHistoricalBars':False,'sha256':hashes}


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--workspace', required=True,type=Path); ap.add_argument('--tdx-root',required=True,type=Path)
    args = ap.parse_args(); print(json.dumps(audit(args.workspace,args.tdx_root),ensure_ascii=False,indent=2))
