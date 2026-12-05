"""Bounded privacy check for this task's own evidence; report only paths, never matching text."""
import argparse, base64, hashlib, html, io, json, os, re, sys, zipfile
from pathlib import Path

def locate(directory, digest):
    """The local original keeps its own file name; locate it by content hash instead of by name."""
    for entry in sorted(Path(directory).iterdir()):
        if not entry.is_file(): continue
        data = entry.read_bytes()
        if hashlib.sha256(data).hexdigest() == digest: return data
    raise FileNotFoundError(f'local original not found in {directory}: sha256 {digest}')
p=argparse.ArgumentParser();p.add_argument('--original',action='store_true');p.add_argument('paths',nargs='+');args=p.parse_args()
markers=[]
if args.original:
    source=locate(os.environ['M9_COMPARE_WITNESS_DIR'],'ce148938a683c5299ed92f626f98daf2698c78e32aaad9005d74e3d8494fcc09').decode('gb18030').strip()
    markers.extend([line.strip() for line in source.splitlines() if len(line.strip())>=24]);assert markers
else:
    markers=[os.environ['M9_REPORT_CANARY']];assert len(markers[0])>=16
# HTML report embeds a ZIP; failures may contain JSON-escaped input or a DOM snapshot.
def contains(data,depth=0):
    if depth>4: raise ValueError('unexpected nested report')
    if data.startswith(b'PK\x03\x04'):
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            return any(contains(z.read(n),depth+1) for n in z.namelist() if not n.endswith('/'))
    raw=data.decode('utf8',errors='ignore');txt=html.unescape(raw)
    if any(m in txt or json.dumps(m,ensure_ascii=True)[1:-1] in txt for m in markers):return True
    return any(contains(base64.b64decode(s),depth+1) for s in re.findall(r'data:application/zip;base64,([A-Za-z0-9+/=]+)',raw))
hits=[];count=0
for arg in args.paths:
    root=Path(arg); files=[root] if root.is_file() else sorted(root.rglob('*'))
    for f in files:
        if f.is_file() and f.suffix.lower() in {'.html','.md','.json','.log','.zip','.txt','.yaml'}:
            count+=1
            if contains(f.read_bytes()):hits.append(str(f))
print(json.dumps({'filesChecked':count,'matchingPaths':hits},ensure_ascii=False)); sys.exit(2 if not count else 1 if hits else 0)
