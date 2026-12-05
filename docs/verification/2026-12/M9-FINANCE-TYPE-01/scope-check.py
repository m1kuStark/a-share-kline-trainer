"""Compare the candidate to saved WORKTREE bytes, not just to its shared HEAD.
Run from the worktree root. Never edits files. Exit 1 on drift outside the card,
a changed protected input, or a changed product/test/spec since independent review.
"""
import fnmatch, hashlib, json, re, subprocess, sys
from pathlib import Path

v = Path(__file__).resolve().parent
base = json.loads((v/'baseline.json').read_bytes())
card = json.loads(re.search(r'```json\s*(.*?)\s*```', Path('docs/work-items/tasks/M9-FINANCE-TYPE-01.md').read_text(encoding='utf8'), re.S).group(1))
scope = json.loads((v/'review-scope.json').read_bytes())
def sha(path):
    p = Path(path)
    if not p.is_file(): return None
    h = hashlib.sha256()
    with p.open('rb') as f:
        for chunk in iter(lambda: f.read(2**20), b''): h.update(chunk)
    return h.hexdigest()
def git(*args):
    return subprocess.check_output(['git', *args], stderr=subprocess.PIPE)
def listed(*args):
    return set(x.decode('utf8') for x in git(*args).split(b'\0') if x)
def allowed(p):
    return any(fnmatch.fnmatchcase(p,g) for g in card['allowed_paths'])
assert sha(base['preexistingFilesManifest']) == base['preexistingManifestSha256']
previous = json.loads(Path(base['preexistingFilesManifest']).read_bytes())
now = listed('diff','--name-only','--no-renames','-z','HEAD') | listed('ls-files','--others','--exclude-standard','-z')
old = set(previous['dirtyPaths'])
delta = {f for f in (now | old) if f not in old or sha(f) != previous['sha256'][f]}
protected = [f for f,expected in base['protectedInputs'].items() if sha(f)!=expected]
review_drift = [f for f,record in scope['files'].items() if sha(f)!=record['afterSha256']]
harness=Path('../../../.zcode/skills/ai-harness'); changed_harness=[f for f,x in base['harnessInputs'].items() if sha(harness/('matrix' if f.endswith('.yaml') else 'scripts')/f)!=x]
rawroot=Path(r'D:/MySoftWares/TDX');raw_changed=[f for f,x in base['localReadOnlyInputs'].items() if sha(rawroot/f)!=x]
head=git('rev-parse','HEAD').decode().strip(); external_state=json.loads(Path('../../../.control/trainer-state.json').read_text(encoding='utf-8-sig'))
invalid=sorted(f for f in delta if not allowed(f));out={'comparison':'byte digest against pre-task dirty/untracked files + newly dirty paths at same HEAD; ignored build outputs are not source edits', 'baseHead':base['head'], 'head':head,'baselineArchiveValid':sha(base['restoreArchive'])==base['archiveSha256'],'preexistingDirtyFiles':len(old),'preservedDirtyFilesOutsideScope':sum(not allowed(f) and f not in delta for f in old),'outsideScopeChanges':invalid,'changedProtectedInputs':protected,'changedHarnessInputs':changed_harness,'changedReadOnlyJourneyInputs':raw_changed,'changedSinceReview':review_drift,'stateRevision':external_state['state_revision'],'activeTask':external_state['active_task'],'deltaOutsideEvidence':sorted(f for f in delta if not f.startswith('docs/verification/2026-12/M9-FINANCE-TYPE-01/')),'productTestSpecDigest':hashlib.sha256(json.dumps({f:r['afterSha256'] for f,r in scope['files'].items()},sort_keys=True,separators=(',',':')).encode()).hexdigest()}
print(json.dumps(out,ensure_ascii=False,indent=2)); sys.exit(int(not out['baselineArchiveValid'] or head!=base['head'] or bool(invalid or protected or changed_harness or raw_changed or review_drift)))
