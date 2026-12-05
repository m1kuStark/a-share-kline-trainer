"""Read the pinned, unmodified formula-python zip directly. No pip, network or market files."""
import hashlib
import json
import math
from pathlib import Path
import sys
import zipfile

rev = '3e4c871b2e9bb5fe9e160f5cc986286c53fcb36a'
archive = Path(sys.argv[1]).resolve()
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
assert digest == 'f5ad5a0db31ea335d90131e7ff65de9db980905123f5438ec5248d65fc85e70d'
with zipfile.ZipFile(archive) as z:
    assert f'formula-python-{rev}/formula_python/engine.py' in z.namelist()
sys.path.insert(0, f'{archive}/formula-python-{rev}')
from formula_python import FormulaEngine, MarketData

bars = [MarketData(open=10, close=c, high=max(10,c)+1, low=min(10,c)-1, volume=10000+125*i)
        for i,c in enumerate([10,11,9,13,8,12,7,14,8,12])]
results = {}
for k,source in {'ma':'均线:MA(CLOSE,3);', 'volume':'量:VOL,VOLSTICK; 比:VOL/REF(VOL,1),NODRAW;',
                 'text':"DRAWTEXT(C>O,L,'标');", 'kdj':'K值:"KDJ.K"(5,2,3);', 'week':'周值:"MACD.DIF#WEEK";'}.items():
    try:
        r = FormulaEngine().run(source,bars)
        results[k] = {'source':source, 'outputs':[{'name':o.name,'first3':[v if math.isfinite(v) else None for v in o.data[:3]],
                      'hidden':o.style.hidden if o.style else False} for o in r.outputs],
                      'drawings':[(e.function,e.bar_index) for e in r.drawings]}
    except Exception as e:
        results[k] = {'source':source,'errorType':type(e).__name__,'error':str(e)}
assert results['ma']['outputs'][0]['first3'] == [None,None,10]
assert results['volume']['outputs'][0]['first3'][0] == 10000
assert results['volume']['outputs'][1]['hidden']
assert [i for fn,i in results['text']['drawings'] if fn=='DRAWTEXT'] == [1,3,5,7,9]
assert results['kdj']['errorType'] == 'ParserError'
assert results['week']['errorType'] == 'FormulaRuntimeError'
print(json.dumps({'revision':rev,'archiveSha256':digest,'rows':len(bars),'report':results},indent=2,allow_nan=False))