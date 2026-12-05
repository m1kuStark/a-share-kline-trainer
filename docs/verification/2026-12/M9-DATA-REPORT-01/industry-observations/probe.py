"""Compare two observed ordinary-industry catalogs. No as-of filling or writes to inputs."""
import argparse
import csv
from collections import Counter
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import re

CN = timezone(timedelta(hours=8))
MARKETS = {'0': 'sz', '1': 'sh', '2': 'bj'}


def unique(table, key, value):
    if key in table and table[key] != value:
        raise ValueError(f'ambiguous membership or catalog entry for {key}')
    table[key] = value


def compare(inputs, captured):
    rank = '\n'.join(inputs['rank_md'].decode('utf-8-sig').splitlines())
    asof = re.search(r'^# .*· (\d{4}-\d{2}-\d{2})$', rank, re.M).group(1)
    generated = re.search(r'^- 生成时间：(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)', rank, re.M).group(1)
    if '- 行业分类：通达信 56 行业（本地 tdxhy.cfg' not in rank:
        raise ValueError('archive does not declare the ordinary 56-industry taxonomy')
    old_indices = {}
    for name, index in re.findall(r'^\|\s*\d+\s*\|\s*([^|`]+?)\s*`880:(880\d{3})`\s*\|', rank, re.M):
        unique(old_indices, name.strip(), index)
    current_roots = {}
    for line in inputs['tdxzs3.cfg'].decode('gb18030').splitlines():
        r = line.split('|')
        if len(r) >= 6 and r[2] == '2' and re.fullmatch(r'T\d{4}', r[5]) and re.fullmatch(r'880\d{3}', r[1]):
            unique(current_roots, r[5], (r[0], r[1]))
    if len(current_roots) != 56 or len(old_indices) != 56 or set(old_indices.items()) != set(current_roots.values()):
        raise ValueError('rank and catalog cannot be matched on the same 56 names AND index codes')
    old, current = {}, {}
    reader = csv.DictReader(StringIO(inputs['rank_csv'].decode('utf-8-sig')))
    count = 0
    for row in reader:
        count += 1
        if not re.fullmatch(r'(?:sz|sh|bj)\d{6}', row['代码']):
            raise ValueError('malformed exchange-qualified archive symbol')
        unique(old, row['代码'], (row['名称'], row['行业']))
    for line in inputs['tdxhy.cfg'].decode('gb18030').splitlines():
        r = line.split('|')
        if len(r) >= 3 and r[0] in MARKETS and re.fullmatch(r'\d{6}', r[1]):
            unique(current, MARKETS[r[0]] + r[1], r[2][:5])
    changed, missing, same = [], 0, 0
    for symbol, (name, old_name) in sorted(old.items()):
        now = current_roots.get(current.get(symbol))
        if not now or old_name not in old_indices:
            missing += 1  # An unobserved symbol is not evidence of a move.
        elif now[1] == old_indices[old_name]:
            same += 1
        else:
            changed.append({'symbol': symbol, 'name': name, 'old': {'name': old_name, 'index': old_indices[old_name]},
                            'current': {'name': now[0], 'index': now[1], 'root': current[symbol]},
                            'effectiveFrom': None, 'publishedAt': None, 'usableOnHistoricalBars': False})
    headers = [line[1:].split(',') for line in inputs['infoharbor_block.dat'].decode('gb18030').splitlines() if line.startswith('#')]
    if not headers or any(len(h) < 3 for h in headers):
        raise ValueError('unrecognized block headers')
    return {'taxonomy': 'TDX ordinary, 56 roots', 'rankMarketDate': asof,
            'rankGeneratedAt': datetime.fromisoformat(generated).replace(tzinfo=CN).isoformat(),
            'catalogObservedAt': captured.isoformat(), 'files': {k: sha256(v).hexdigest() for k, v in inputs.items()},
            'rankRows': count, 'distinctRankSymbols': len(old), 'unchangedBetweenObservations': same,
            'unmatched': missing, 'differencesBetweenObservations': changed,
            'blockHeaderTypes': dict(Counter(h[0].split('_')[0] for h in headers)),
            'ordinaryIndicesInBlockHeaders': sorted({h[2] for h in headers} & set(old_indices.values()))}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for param in ('tdx-root', 'rank-md', 'rank-csv'):
        parser.add_argument('--' + param, required=True, type=Path)
    args = parser.parse_args()
    cache = args.tdx_root / 'T0002' / 'hq_cache'
    files = {'rank_md': args.rank_md, 'rank_csv': args.rank_csv,
             **{f: cache / f for f in ('tdxhy.cfg', 'tdxzs3.cfg', 'infoharbor_block.dat')}}
    inputs = {key: path.read_bytes() for key, path in files.items()}
    print(json.dumps(compare(inputs, datetime.now(CN).replace(microsecond=0)), ensure_ascii=False, indent=2))
