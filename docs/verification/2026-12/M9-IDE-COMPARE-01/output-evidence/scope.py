"""Verify only the turn's delta at this dirty HEAD; do not accept an earlier task's receipts."""
from pathlib import Path
import datetime, difflib, hashlib, json, os, re, subprocess, sys

root = Path.cwd()
v = Path(__file__).resolve().parent
start = json.loads((v / 'opening.json').read_bytes())
sha = lambda b: hashlib.sha256(b).hexdigest()
git = lambda *args: subprocess.check_output(['git', *args], stderr=subprocess.PIPE)

def digest(p):
    p = Path(p)
    return sha(p.read_bytes()) if p.is_file() else None

baseline_file = Path(start['dirtyMap'])
assert digest(baseline_file) == start['dirtyMapSha256']
prior = json.loads(baseline_file.read_bytes())
now = {p.decode() for data in [git('diff','--name-only','--no-renames','-z','HEAD'),git('ls-files','--others','--exclude-standard','-z')] for p in data.split(b'\0') if p}
subtree = v.relative_to(root).as_posix() + '/'
changed = sorted(p for p in now | set(prior) if (p in now) != (p in prior) or digest(p) != prior.get(p))
delta = [p for p in changed if not p.startswith(subtree)]
unexpected = [p for p in delta if p not in start['scope']]
old = Path(start['priorBytes']); difftext = []; product_additions = []
for p in delta:
    if p not in start['scope']:
        continue
    a = (old/p).read_text(encoding='utf8').splitlines(keepends=True)
    b = Path(p).read_text(encoding='utf8').splitlines(keepends=True)
    patch = list(difflib.unified_diff(a,b,'a/'+p,'b/'+p,n=2));difftext.extend(patch)
    if p in ['web/src/nativeExportComparison.ts','web/src/components/FormulaExportCompare.vue']:
        product_additions.extend((p,l[1:]) for l in patch if l.startswith('+') and not l.startswith('+++'))
if '--patch' in sys.argv:
    (v/'turn.diff').write_bytes(''.join(difftext).encode())
code_hits=[p for p,l in product_additions if re.search(r'(?<![0-9])(?:[0-9]{6}|20[0-9]{2}[-/]\d{2}[-/]\d{2})(?![0-9])',l)]
identity={p:digest(p) for p in start['scope'] if p in delta};prod={p:identity[p] for p in identity if p in ['web/src/nativeExportComparison.ts','web/src/components/FormulaExportCompare.vue']}
private=Path(os.environ['LOCALAPPDATA'])/'KLineTrainer/FormulaSamples';inputs={str(p.relative_to(private)):digest(p) for p in private.rglob('*') if p.is_file()}
private_match=sha(json.dumps(inputs,sort_keys=True).encode())==start['privateInputAggregate']
state=json.loads(Path('../../../.control/trainer-state.json').read_text(encoding='utf-8-sig'))
head=git('rev-parse','HEAD').decode().strip()
result=dict(baselineHead=start['head'],head=head,preexistingDirtyFiles=len(prior),unchangedOutsideTurn=sum(p not in start['scope'] and p not in changed for p in prior),unexpectedDelta=unexpected,scopedFileDigests=identity,productDigest=sha(json.dumps(prod,sort_keys=True).encode()),newProductLines=len(product_additions),sixDigitCodeOrDateLiteralsOnAddedProductLines=code_hits,privateSampleCount=len(inputs),privateInputsUnchanged=private_match,stateRevision=state['state_revision'],activeTask=state['active_task'],probeScope='digest of prior dirty paths, plus newly dirty paths, ignoring runtime/build files; literal check covers added product lines only')
print(json.dumps(result,ensure_ascii=False,indent=2));sys.exit(int(bool(unexpected or code_hits or not private_match or head!=start['head'])))
