"""Check this task's delta against the dirty opening checkout. No private text is emitted."""
import datetime, hashlib, json, os, subprocess, sys
from pathlib import Path

root=Path.cwd(); here=Path(__file__).resolve().parent; start=json.loads((here/'opening.json').read_bytes())
sha=lambda b:hashlib.sha256(b).hexdigest()
digest=lambda p:sha(p.read_bytes()) if p.is_file() else None
git=lambda *args:subprocess.check_output(['git',*args],stderr=subprocess.PIPE)
private_map=Path(os.environ['LOCALAPPDATA'])/start['localMapRelative']
if digest(private_map)!=start['dirtyMapSha256']: sys.exit('opening map cannot be verified')
prior=json.loads(private_map.read_bytes());now={p.decode() for data in [git('diff','--name-only','--no-renames','-z','HEAD'),git('ls-files','--others','--exclude-standard','-z')] for p in data.split(b'\0') if p}
changed={p for p in set(prior)|now if (p in now)!=(p in prior) or digest(root/p)!=prior.get(p)}
prefix=here.relative_to(root).as_posix()+'/';declared={p for p in start['scope'] if not p.endswith('/**')}
unexpected=sorted(p for p in changed if p not in declared and not p.startswith(prefix))
head=git('rev-parse','HEAD').decode().strip();state=json.loads(Path('../../../.control/trainer-state.json').read_bytes());source=Path(os.environ.get('M9_STUDIO_WITNESS_DIR',str(Path(os.environ['LOCALAPPDATA'])/'KLineTrainer/FormulaSamples/2026-12-01-M9')))
inputs={p.name:digest(p) for p in source.glob('*.txt')};files={p:digest(root/p) for p in sorted(declared)};code={p:h for p,h in files.items() if p.endswith('.ts')};candidate=sha(json.dumps(code,sort_keys=True).encode());safe=not unexpected and head==start['head'] and inputs==start['inputs'] and all(files.values()) and state['state_revision']==start['stateRevision'] and state['active_task']==start['activeTask'] and git('branch','--show-current').decode().strip()==start['branch']
print(json.dumps(dict(checkedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),head=head,branch=git('branch','--show-current').decode().strip(),openingDirtyPaths=len(prior),unchangedPreexistingOutsideTurn=sum(p not in declared and not p.startswith(prefix) and p not in changed for p in prior),unexpectedDelta=unexpected,scopedFiles=files,scopedCodeSha256=candidate,unchangedPrivateInputs=inputs==start['inputs'],inputsChecked=len(inputs),stateRevision=state['state_revision'],activeTask=state['active_task'],scopeExit=int(not safe)),ensure_ascii=False,indent=2));sys.exit(int(not safe))
