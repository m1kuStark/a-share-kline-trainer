"""Audit newly inserted/replaced production lines against witnessed stock and date literals. Not a whole-repo proof."""
from pathlib import Path
import json, difflib, zipfile, hashlib
v=Path(__file__).resolve().parent
ref=json.loads((v/'review-scope.json').read_bytes());base=json.loads((v/'baseline.json').read_bytes())
seen_days=json.loads((v/'local-days-final.json').read_bytes())['records'];codes={item['input'][-6:] for item in seen_days}|{'300857','002594','510300','510500'};dates={date for item in seen_days for date in item['datesChecked']}|{'2025-01-02','2026-12-02'}
needles=codes|dates|{date.replace('-','') for date in dates}|{'V7.71'}; paths=[p for p in ref['files'] if p.startswith(('web/src/','server/src/'))];matches={};count=0
with zipfile.ZipFile(base['restoreArchive']) as archive:
 for path in paths:
  data=Path(path).read_bytes();assert hashlib.sha256(data).hexdigest()==ref['files'][path]['afterSha256'];before=archive.read(path).decode().splitlines();after=data.decode().splitlines();hits=[]
  for operation,_,_,start,end in difflib.SequenceMatcher(None,before,after,autojunk=False).get_opcodes():
   if operation not in ('replace','insert'):continue
   for n in range(start,end):
    count+=1;hits.extend({'line':n+1,'literal':token} for token in sorted(needles) if token in after[n]);
  if hits:matches[path]=hits
result={'question':'Literal scan of new product lines for these sampled identities and dates only; not proof about all legacy code or every possible special case.','files':paths,'addedOrReplacedLines':count,'symbols':sorted(codes),'dates':sorted(dates),'matches':matches,'intentionalRules':'Public exchange ranges and public/legacy board enumerations. Examples belong to tests or documentation.'}
print(json.dumps(result,ensure_ascii=False,indent=2));raise SystemExit(int(bool(matches)))
