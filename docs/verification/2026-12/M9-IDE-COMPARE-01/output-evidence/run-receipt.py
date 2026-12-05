"""Receipt for completed isolated runs, without storing input tables, formula code or personal databases."""
from pathlib import Path
import hashlib, json, re, sys
v = Path(__file__).resolve().parent
sha = lambda b: hashlib.sha256(b).hexdigest()
def manifest(name):
    match = re.search(r'^Run manifest: (.+)$',(v/name).read_text(encoding='utf8'),re.M)
    assert match, name
    return json.loads(Path(match[1].strip()).read_bytes())
def digests(start):
    source = Path(start)
    return {p.relative_to(source).as_posix():sha(p.read_bytes()) for p in sorted(source.rglob('*')) if p.is_file()}
def asset_summary(m):
    return {k:{'files':len(d), 'filesAndBytesSha256':sha(json.dumps(d,sort_keys=True).encode())} for k in ['webDir','serverDir'] if (d:=digests(m[k]))}
def read_logs(m):
    artifacts=Path(m['artifactsDir']); res=json.loads((artifacts/'browser-results.json').read_bytes());stats=res['stats']; suites=[]
    def visit(s):
        suites.extend((sp['title'],t['status'],len(t['results'])) for sp in s.get('specs',[]) for t in sp['tests']);[visit(sub) for sub in s.get('suites',[])]
    for s in res['suites']:visit(s)
    log=artifacts/'server.log'; data=log.read_bytes(); requests=[]
    for line in data.splitlines():
        if line[:1]!=b'{':continue
        try: entry=json.loads(line)
        except ValueError:continue
        if 'req' in entry and 'url' in entry['req']:requests.append(entry['req']['url'].split('?',1)[0])
    assert len(requests)>0 and len(suites)>0
    return {'runId':m['runId'],'commit':m['commit'],'artifacts':str(artifacts),'dbIsRunLocal':Path(m['databasePath']).parent==Path(m['runDir']), 'tdxSnapshotIsRunLocal':Path(m['tdxRoot']).parent==Path(m['runDir']), 'testResults':{k:stats[k] for k in ('expected','unexpected','skipped','flaky')},'attempts':sum(x[2] for x in suites),'witnessEnabled':any('原生导出在 Edge' in x[0] for x in suites),'canaryEnabled':any('合成私件输入' in x[0] for x in suites),'requestsRecorded':len(requests),'selectDirectoryRequests':requests.count('/api/setup/select-directory'),'serverLogSha256':sha(data),'runAssets':asset_summary(m)}
reviewed=sys.argv[1:2]==['edge-after-review.txt'];production=manifest('production-reviewed.txt' if reviewed else 'production.txt');m=manifest(sys.argv[1] if len(sys.argv)>1 else 'edge-verified.txt'); r=read_logs(m);pr=read_logs(manifest('edge-run.txt'));assert pr['testResults']['unexpected']==1
sources={p:sha(Path(p).read_bytes()) for p in ['web/src/nativeExportComparison.ts','web/src/components/FormulaExportCompare.vue','e2e/formula-export-compare.spec.ts','server/test/formula-export-compare.test.ts']};frozen=json.loads((v/('reviewed-start-scope.json' if reviewed else 'final-start-scope.json')).read_bytes())['scopedFileDigests'];unchanged=all(frozen[p]==h for p,h in sources.items()); images={}
for name in ['native-match.png','column-evidence-light.png','column-evidence-dark.png']:
    hits=list(Path(m['artifactsDir']).rglob(name));assert len(hits)==1,name; images[name]=sha(hits[0].read_bytes());
    if '--copy-public-screens' in sys.argv: (v/name).write_bytes(hits[0].read_bytes())
print(json.dumps({'fullRun':r,'earlierRun':{'runId':pr['runId'],'results':pr['testResults']},'production':{'runId':production['runId'],'commit':production['commit'],'assetIdentity':asset_summary(production)},'finalTestAndProductFilesUnchangedSinceRunStart':unchanged,'fileDigests':sources,'publicEvidenceImageDigests':images},ensure_ascii=False,indent=2));
counts=r['testResults'];sys.exit(int(not (r['dbIsRunLocal'] and r['tdxSnapshotIsRunLocal'] and r['witnessEnabled'] and r['canaryEnabled'] and unchanged and r['selectDirectoryRequests']==0 and counts['expected']==r['attempts'] and all(counts[k]==0 for k in ['unexpected','skipped','flaky']))))
