"""Run a real isolated Edge journey; verify reporter/log outputs rather than modifying them.
Usage (candidate root): py -3 <this file> synthetic|failure|closed|hidden|original|group <receipt.json>
For original/group set M9_STUDIO_WITNESS_DIR. No canary text or private source in the receipt.
"""
import base64, hashlib, html, io, json, os, re, secrets, subprocess, sys, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
GROUP = ['formula-studio', 'formula-export-compare', 'formula-chart', 'formula-dialect', 'formula-manager', 'operation-trace']
PROBE = '工作台原件报告边界使用独立合成标记'
ORIGINAL = '本机三份未改原式在工作台给出本步结果或确切缺项'
GUARD = '工作台验证器拒绝关闭页和隐藏读数'
NEGATIVE = {'failure':'failure-control', 'closed':'page-closed', 'hidden':'hidden-line'}

def scan(paths, markers):
    variants = {v for m in markers for v in (m, json.dumps(m, ensure_ascii=False)[1:-1], json.dumps(m, ensure_ascii=True)[1:-1])}
    enc = {v.encode(e) for v in variants for e in ('utf-8', 'utf-16le', 'utf-16be')}

    hits, counts = set(), {'files': 0, 'zipMembers': 0, 'embeddedHtmlZips': 0}
    def visit(data, label, depth=0):
        if depth > 8: raise ValueError('unexpected archive depth')
        if any(m in data for m in enc): hits.add(label)
        if data.startswith(b'PK\x03\x04'):
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                for name in z.namelist():
                    if not name.endswith('/'):
                        counts['zipMembers'] += 1
                        visit(z.read(name), label, depth + 1)
            return
        if re.search(rb'&(?:amp;|lt;|gt;|quot;|#)', data):
            decoded = html.unescape(data.decode('utf8', errors='ignore'))
            if any(v in decoded for v in variants): hits.add(label)
        if b'data:application/zip;base64,' in data:
            for b64 in re.findall(rb'data:application/zip;base64,([A-Za-z0-9+/=]+)', data):
                counts['embeddedHtmlZips'] += 1
                visit(base64.b64decode(b64, validate=True), label, depth + 1)
    for directory in paths:
        if not directory.exists(): raise ValueError('scan input missing')
        for p in ([directory] if directory.is_file() else sorted(directory.rglob('*'))):
            if p.is_file():
                counts['files'] += 1
                visit(p.read_bytes(), p.relative_to(directory.parent).as_posix())
    return dict(**counts, matchingPaths=sorted(hits))

# The local originals keep their own file names; locate them by content hash instead of by name.
ORIGINAL_HASHES = {
    '本机公式A': 'ce148938a683c5299ed92f626f98daf2698c78e32aaad9005d74e3d8494fcc09',
    '本机公式B': '750bd635498cddca105490d398bc2f9ea0895507ab66b535467e2a24289fa139',
    '本机公式C': 'ab744e1dc171e5f388365d2a34aef24f44906a9deb1b06234e42c22f3d239075',
}


def locate(directory, digest):
    for entry in sorted(Path(directory).iterdir()):
        if not entry.is_file(): continue
        data = entry.read_bytes()
        if hashlib.sha256(data).hexdigest() == digest: return data
    raise FileNotFoundError(f'local original not found in {directory}: sha256 {digest}')


def original_lines(directory):
    markers = set()
    for title in ('本机公式A', '本机公式B', '本机公式C'):
        text = locate(directory, ORIGINAL_HASHES[title]).decode('gb18030')
        lines = {l.strip() for l in text.splitlines() if len(l.strip()) >= 24}
        if not lines: raise ValueError('original has no scan markers')
        markers.update(lines)
    return markers


def required_attachments(mode, artifact_dir, tests):
    if mode=='group': return True  # Default trace policy; only the dedicated probes force it on.
    required = {'trace', 'error-context'} if mode in NEGATIVE else {'trace'}
    if len(tests)!=1 or len(tests[0][2])!=1: return False
    found = set(); root = (artifact_dir/'test-results').resolve()
    for a in tests[0][2][0].get('attachments', []):
        if a.get('name') not in required or not a.get('path'): continue
        path = Path(a['path']).resolve()
        if root not in path.parents or not path.is_file() or not path.stat().st_size: continue
        if a['name']=='trace':
            if not zipfile.is_zipfile(path): continue
            with zipfile.ZipFile(path) as z:
                if not any(n.endswith('.trace') for n in z.namelist()): continue
        found.add(a['name'])
    return found==required


def original_receipt_ok(art, directory):
    png=art/'screenshots/studio-zhixing-chart.png'; path=art/'screenshots/studio-witness.json'
    if not path.is_file() or not png.is_file() or png.read_bytes()[:8]!=b'\x89PNG\r\n\x1a\n': return False
    doc=json.loads(path.read_bytes()); expected=[('本机公式A',None,['DIFF','DEA','MACD']), ('本机公式B','HYBLOCK',[]), ('本机公式C','FROMOPEN',[])]
    entries=doc.get('receipt',[])
    if doc.get('nativeComparison') is not False or len(entries)!=len(expected): return False
    for row,(name,missing,lines) in zip(entries,expected):
        fingerprint=hashlib.sha256(locate(directory, ORIGINAL_HASHES[name])).hexdigest()
        if (row.get('title'),row.get('sha256'),row.get('syntax'),row.get('ok'),row.get('lines'),row.get('firstMissing'))!=(name,fingerprint,'通过',missing is None,lines,missing): return False
        if row['calculate']<=0 or row['displayBase']!=min(120,row['calculate']) or row['from']>row['to']: return False
    return True


def cases(res):
    out = []
    def visit(s):
        for spec in s.get('specs', []):
            for t in spec['tests']: out.append((spec['title'], t['status'], t['results']))
        for child in s.get('suites', []): visit(child)
    for suite in res['suites']: visit(suite)
    return out

def candidate_digest():
    scope=json.loads((HERE/'opening.json').read_bytes())['scope']
    codes={p:hashlib.sha256(Path(p).read_bytes()).hexdigest() for p in scope if p.endswith('.ts')}
    return hashlib.sha256(json.dumps(codes,sort_keys=True).encode()).hexdigest()


def main(mode, receipt_name):
    if mode not in ('synthetic','failure','closed','hidden','original','group') or Path(receipt_name).name != receipt_name or not receipt_name.endswith('.json'): raise ValueError('bad arguments')
    out = HERE / receipt_name
    if out.exists(): raise ValueError('receipt exists; use a fresh name')
    env = dict(os.environ, TDX_ROOT=os.environ.get('TDX_ROOT') or r'D:\MySoftWares\TDX', PYTHONUTF8='1')
    original_dir = env.get('M9_STUDIO_WITNESS_DIR')
    for k in ('M9_STUDIO_REPORT_GUARD','M9_STUDIO_REPORT_CANARY','M9_STUDIO_CANARY_MARKER','M9_STUDIO_CANARY_FAIL','M9_STUDIO_WITNESS_DIR','M9_COMPARE_WITNESS_DIR','M9_REPORT_CANARY','M9_REPORT_FAIL','TRAINER_TRACE'): env.pop(k,None)
    markers = []
    if mode in ('synthetic','failure','closed','hidden','group'):
        markers.append(secrets.token_hex(32));env.update(M9_STUDIO_REPORT_CANARY='1', M9_STUDIO_CANARY_MARKER=markers[-1], M9_STUDIO_CANARY_FAIL=str(int(mode in ('failure','closed'))))
    if mode in ('closed','hidden'): env['M9_STUDIO_REPORT_GUARD']=mode
    if mode in ('original','group'):
        if not original_dir or not Path(original_dir).is_dir(): raise ValueError('authorized original directory required')
        env['M9_STUDIO_WITNESS_DIR']=original_dir
    if mode=='group':
        markers.append(secrets.token_hex(32));env.update(M9_COMPARE_WITNESS_DIR=original_dir, M9_REPORT_CANARY=markers[-1])
    args = ['e2e/'+name+'.spec.ts' for name in (GROUP if mode=='group' else ['formula-studio'])]
    if mode!='group': args += ['--grep', ORIGINAL if mode=='original' else GUARD if mode in ('closed','hidden') else PROBE, '--trace','on']
    args += ['--retries=0']
    # Same entry as npm run journey, no shell interpolation (especially on Windows).
    command=['node','--import','tsx','scripts/runtime.ts','journey',*args]
    start=candidate_digest(); checker=hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    proc=subprocess.run(command,capture_output=True,env=env)
    m=re.search(rb'^Run manifest: ([^\r\n]+)',proc.stdout,re.M)
    if not m: raise RuntimeError('missing manifest; launcher exit '+str(proc.returncode))
    run=json.loads(Path(os.fsdecode(m[1])).read_bytes()); work=Path(run['runDir']);art=work/'artifacts';logs=work/'logs'
    mandatory=[art/'browser-results.json', art/'html/index.html', art/'journey.log', logs/'operations.log']
    if not all(p.is_file() and p.stat().st_size for p in mandatory): raise RuntimeError('missing reporter or operation log: '+run['runId'])
    result=json.loads(mandatory[0].read_bytes()); tests=cases(result); audit=scan([art,logs],markers)
    stats=result['stats'];retries=sum(len(rs)-1 for _,_,rs in tests);errors='\n'.join(err.get('message','') for _,_,rs in tests for r in rs for err in r.get('errors',[]))
    match=re.search(r'工作台原件验证失败：([a-z-]+)',errors); actual_stage=match[1] if match else None
    checkpoint=actual_stage=='failure-control'
    events=[json.loads(line) for p in sorted(logs.glob('operations.log*')) for line in p.read_bytes().splitlines() if line]
    formula=[e for e in events if e.get('type')=='api' and re.match(r'^[A-Z]+ /api/formulas(?:/|$)', e['action'])]
    server_requests=[r['req']['url'].split('?')[0] for ln in (art/'server.log').read_bytes().splitlines() if ln.startswith(b'{') and (r:=json.loads(ln)).get('req',{}).get('url')]
    picker=server_requests.count('/api/setup/select-directory')
    attached=required_attachments(mode,art,tests)
    originals=all_originals=None
    receipt_ok=True
    if mode in ('original','group'):
        legacy=HERE.parent/'M9-IDE-COMPARE-01/output-evidence/share-scan.py'
        scan_proc=subprocess.run([sys.executable,str(legacy),original_dir,str(art),str(logs)],capture_output=True,env=env)
        originals=json.loads(scan_proc.stdout.decode('utf8')); originals['exit']=scan_proc.returncode
        # The historical scanner restricts its file suffixes; also cover rotated logs and arbitrary attachments.
        all_originals=scan([art,logs],original_lines(original_dir));receipt_ok=original_receipt_ok(art,original_dir)
    checked_sources=[ORIGINAL] if mode=='original' else [GUARD] if mode in ('closed','hidden') else [PROBE] if mode!='group' else [ORIGINAL,PROBE,'原生导出在 Edge 中三线与条件日期对齐并能定位单点负控','独立原件流程不会把合成私件输入写进成功或失败报告']
    present=all(sum(t==name for t,_,_ in tests)==1 for name in checked_sources)
    isolated=(Path(run['databasePath']).parent==work and Path(run['tdxRoot'])==work/'tdx-snapshot' and work.parent==Path.cwd()/'.runs')
    per_suite={s['file']:len(cases({'suites':[s]})) for s in result['suites']}
    expected_suites={n+'.spec.ts' for n in (GROUP if mode=='group' else ['formula-studio'])}
    suites_ok=set(per_suite)==expected_suites and all(per_suite.values()); unchanged=start==candidate_digest() and checker==hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    evaluated=sum(e['action']=='POST /api/formulas/evaluate' and e.get('status')==200 for e in formula)
    min_trials=3 if mode in ('original','group') else 1
    metadata=all('data' not in e and isinstance(e.get('status'),int) and isinstance(e.get('durationMs'),(float,int)) and e['durationMs']>=0 for e in formula)
    green=(proc.returncode==int(mode in NEGATIVE) and stats['unexpected']==int(mode in NEGATIVE) and not stats['skipped'] and not stats['flaky'] and not retries
           and (mode not in NEGATIVE or actual_stage==NEGATIVE[mode]) and present and isolated and bool(server_requests) and not picker and attached and receipt_ok
           and audit['embeddedHtmlZips']>0 and not audit['matchingPaths'] and (not originals or not originals['exit']) and (not all_originals or not all_originals['matchingPaths'])
           and evaluated>=min_trials and metadata and unchanged and suites_ok)
    summary=dict(mode=mode,scopedCodeSha256=start,auditSha256=checker,sourceUnchangedDuringRun=unchanged,suites=per_suite,compiledDiagnosticsSha256=hashlib.sha256((Path(run['serverDir'])/'diagnostics/api.js').read_bytes()).hexdigest(),runId=run['runId'],journeyArguments=args,nativeExit=proc.returncode,stats={k:stats[k] for k in ('expected','unexpected','skipped','flaky')},retries=retries,requiredCasesPresent=present,isolatedDbAndQuotes=isolated,port=run.get('port') or run['baseURL'].rsplit(':',1)[-1],pickerRequests=picker,canarySha256=[hashlib.sha256(m.encode()).hexdigest() for m in markers],artifactScan=audit,originalScan=originals,originalAllFilesScan=all_originals,originalReceiptVerified=receipt_ok if originals else None,forcedAttachmentsVerified=attached if mode!='group' else None,serverRequests=len(server_requests),trialResponses=evaluated,failureCheckpoint=checkpoint,actualCheckpoint=actual_stage,expectedCheckpoint=NEGATIVE.get(mode),formulaOperationRecords=len(formula),formulaRecordsWithData=sum('data' in e for e in formula),attachments=sorted({a['name'] for _,_,rs in tests for r in rs for a in r.get('attachments',[])}),gateExit=int(not green))
    out.write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n',encoding='utf8');print(json.dumps({k:summary[k] for k in ('mode','runId','nativeExit','stats','gateExit')},ensure_ascii=False));return int(not green)

if __name__=='__main__': sys.exit(main(*sys.argv[1:]))
