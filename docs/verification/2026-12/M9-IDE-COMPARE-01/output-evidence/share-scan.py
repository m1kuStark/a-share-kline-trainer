"""Report path matches only. Inspect text, ZIPs and HTML's embedded ZIP for three authorized local formula sources."""
import base64, hashlib, html, io, json, re, sys, zipfile
from pathlib import Path
src=Path(sys.argv[1]); assert len(sys.argv)>2
def locate(directory, digest):
    """The local originals keep their own file names; locate them by content hash instead of by name."""
    for entry in sorted(directory.iterdir()):
        if not entry.is_file(): continue
        data = entry.read_bytes()
        if hashlib.sha256(data).hexdigest() == digest: return data
    raise FileNotFoundError(f'local original not found in {directory}: sha256 {digest}')
markers=set()
for digest in ['ce148938a683c5299ed92f626f98daf2698c78e32aaad9005d74e3d8494fcc09','750bd635498cddca105490d398bc2f9ea0895507ab66b535467e2a24289fa139','ab744e1dc171e5f388365d2a34aef24f44906a9deb1b06234e42c22f3d239075']:
    source=locate(src,digest).decode('gb18030'); lines={l.strip() for l in source.splitlines() if len(l.strip())>=24};assert lines
    for l in lines:
        markers.update([l,json.dumps(l,ensure_ascii=False)[1:-1],json.dumps(l,ensure_ascii=True)[1:-1]])
def contains(data,depth=0):
    if depth>4: raise ValueError('unexpected report nesting')
    if data.startswith(b'PK\x03\x04'):
        with zipfile.ZipFile(io.BytesIO(data)) as z:return any(contains(z.read(n),depth+1) for n in z.namelist() if not n.endswith('/'))
    text=html.unescape(data.decode('utf8',errors='ignore'))
    if any(m in text for m in markers):return True
    return any(contains(base64.b64decode(s),depth+1) for s in re.findall(r'data:application/zip;base64,([A-Za-z0-9+/=]+)',text))
files=set()
for name in sys.argv[2:]:
    p=Path(name).resolve();files.update(i for i in (p.rglob('*') if p.is_dir() else [p]) if i.is_file() and i.suffix.lower() in {'.html','.md','.json','.jsonl','.zip','.log','.txt','.yaml','.diff','.mjs','.py'})
matching=[str(f) for f in sorted(files) if contains(f.read_bytes())];print(json.dumps({'filesChecked':len(files),'sourceCount':3,'matchingPaths':matching,'limits':'text markers >=24 characters, nested HTML/ZIP and escaped text; not a claim about arbitrary substrings or images'},ensure_ascii=False,indent=2));sys.exit(2 if not files else int(bool(matching)))
