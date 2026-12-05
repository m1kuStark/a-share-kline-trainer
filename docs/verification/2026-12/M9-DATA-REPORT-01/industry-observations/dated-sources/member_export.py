"""Audit two dated Tushare CSV exports offline. Research only: dates do not prove disclosure."""
import argparse
import csv
from collections import Counter
from datetime import datetime
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import re
from session_window import exchange_window

OLD, NEW = '880422.TDX', '880493.TDX'
BOARDS = {OLD: '文教休闲', NEW: '软件服务'}
TARGET = '301313.SZ'


def load_csv(path, required):
    raw = path.read_bytes()
    reader = csv.DictReader(StringIO(raw.decode('utf-8-sig'), newline=''))
    fields = reader.fieldnames or []
    if len(set(fields)) != len(fields) or not set(required) <= set(fields):
        raise ValueError(f'{path.name}: expected unique headers including {required}, got {fields}')
    rows = list(reader)
    if any(None in row or None in row.values() for row in rows):
        raise ValueError(f'{path.name}: wrong number of columns')
    return rows, sha256(raw).hexdigest()


TAXONOMY, DATE_BASIS = 'TDX-ordinary-56/type2/T', 'provider-native-trade_date'
CATALOG_SCHEMA={'ts_code','trade_date','idx_type','name','idx_count'}
MEMBER_SCHEMA={'ts_code','trade_date','con_code'}


def page_hash(rows):
    lines=sorted(json.dumps(r, sort_keys=True, separators=(',',':'), ensure_ascii=False) for r in rows)
    return sha256(('\n'.join(lines)).encode('utf-8')).hexdigest()


def page_attested(day, code, meta, rows, proof):
    # The manifest is an independently acquired provider/archive attestation, not inferred from locally supplied rows.
    if not isinstance(proof,dict) or proof.get('schema')!='ordinary-board-export/1' or proof.get('provider')!='Tushare Pro': return False
    version=proof.get('sourceVersion'); evidence=proof.get('versionEvidence'); pages=proof.get('pages')
    if not isinstance(version,str) or not version.strip() or not isinstance(evidence,str) or not evidence.strip() or not isinstance(pages,list): return False
    if not all(isinstance(p,dict) for p in pages): return False
    page=[p for p in pages if (p.get('trade_date'),p.get('ts_code'))==(day,code)]
    if len(page)!=1: return False
    tags={'nativeTradeDate':day,'nativeBoard':code,'taxonomy':TAXONOMY,'dateBasis':DATE_BASIS,'sourceVersion':version,'population':'full_board'}
    if any(page[0].get(k)!=v for k,v in tags.items()) or page[0].get('indexPageSha256')!=page_hash(meta) or page[0].get('membersPageSha256')!=page_hash(rows): return False
    for records,schema in [(meta,CATALOG_SCHEMA),(rows,MEMBER_SCHEMA)]:
        for row in records:
            if not schema <= set(row) or set(row)-schema-set(tags): return False
            if any(row[key]!=value for key,value in tags.items() if key in row): return False
    return True


def board(day, code, catalog, members, proof):
    meta = [r for r in catalog if (r['trade_date'], r['ts_code']) == (day, code)]
    rows = [r for r in members if (r['trade_date'], r['ts_code']) == (day, code)]
    codes = [r['con_code'] for r in rows]
    out = {'expected': None, 'rows': len(codes), 'targetRowSeen': None, 'reason': None}
    if not page_attested(day,code,meta,rows,proof):
        return dict(out, reason='missing_or_inconsistent_source_version')
    if len(meta) != 1 or (meta[0]['name'], meta[0]['idx_type']) != (BOARDS[code], '行业板块'):
        return dict(out, reason='missing_or_ambiguous_board_identity')
    # A positive stock row survives an unrelated page error; only exclusions need complete populations.
    out['targetRowSeen'] = TARGET in codes
    n = str(meta[0]['idx_count'])
    if not re.fullmatch(r'[1-9][0-9]*', n):
        return dict(out, reason='missing_or_invalid_expected_count')
    out['expected'] = int(n)
    if len(set(codes)) != len(codes) or len(codes) > out['expected'] or any(not re.fullmatch(r'[0-9]{6}\.(?:SZ|SH|BJ)', s) for s in codes):
        return dict(out, reason='invalid_member_list')
    if len(codes) != out['expected']:
        out['reason'] = 'incomplete_members'
    return out


def classify(day, catalog, members, proof=None):
    boards = {key: board(day, key, catalog, members, proof) for key in BOARDS}
    old, new = (boards[k]['targetRowSeen'] for k in (OLD, NEW))
    if old and new:
        state = 'conflict'
    elif any(r['reason'] for r in boards.values()):
        state = 'unknown'
    else:
        state = 'old_only' if old else ('new_only' if new else 'neither_in_complete_pair')
    return {'tradeDate': day, 'state': state, 'boards': boards}


def inspect_window(days, catalog, members, proof=None):
    if not days or days != sorted(set(days)) or any(not re.fullmatch(r'[0-9]{8}', d) or datetime.strptime(d, '%Y%m%d').strftime('%Y%m%d') != d for d in days):
        raise ValueError('expected distinct exchange sessions in increasing YYYYMMDD order')
    if days != exchange_window(days[0],days[-1]):
        raise ValueError('missing or non-trading session versus official SZSE calendar')
    sessions = [classify(d, catalog, members, proof) for d in days]
    pairs = [{'lastOldSession': days[i], 'firstNewSession': days[i+1],
              'previousSession': days[i-1] if i else None, 'nextSession': days[i+2] if i+2 < len(days) else None}
             for i in range(len(days)-1) if (sessions[i]['state'], sessions[i+1]['state']) == ('old_only', 'new_only')]
    return {'symbol': TARGET, 'boards': BOARDS, 'sessions': sessions,
            'counts': dict(Counter(r['state'] for r in sessions)), 'adjacentOldToNew': pairs,
            'effectiveFrom': None, 'firstPublishedAt': None, 'usableOnHistoricalBars': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--index', type=Path, required=True, help='one row per target board and exchange session, with idx_count')
    parser.add_argument('--members', type=Path, required=True, help='unfiltered full lists of both boards from the same export/version')
    parser.add_argument('--manifest', type=Path, help='independent source/version/page attestation; missing means only unknown statuses')
    args = parser.parse_args()
    here = Path(__file__).with_name('local-sources.json')
    raw = here.read_bytes()
    index, index_hash = load_csv(args.index, ('ts_code','trade_date','idx_type','name','idx_count'))
    members, members_hash = load_csv(args.members, ('ts_code','trade_date','con_code'))
    proof_raw = args.manifest.read_bytes() if args.manifest else b''
    proof = json.loads(proof_raw) if proof_raw else None
    file_proof_ok = isinstance(proof,dict) and proof.get('indexCsvSha256')==index_hash and proof.get('membersCsvSha256')==members_hash
    result = inspect_window(json.loads(raw)['exchangeSessions'], index, members, proof if file_proof_ok else None)
    result['sourceAttestation']={'provided':bool(proof_raw),'csvHashesMatch':file_proof_ok,'manifestSha256':sha256(proof_raw).hexdigest() if proof_raw else None,
                                 'sourceVersion':proof.get('sourceVersion') if file_proof_ok else None,
                                 'trustBoundary':'Supplied provenance; no signature or first-publication time is independently verified.'}
    result['sha256'] = {'index': index_hash, 'members': members_hash, 'calendarReceipt': sha256(raw).hexdigest()}
    print(json.dumps(result, ensure_ascii=False, indent=2))
