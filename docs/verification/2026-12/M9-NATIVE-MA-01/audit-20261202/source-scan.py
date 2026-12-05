"""Bounded literal search and a content fingerprint; never a proof that code cannot overfit."""
from hashlib import sha256
from pathlib import Path
import json, re

roots = [Path('web/src'),Path('server/src')]
paths=sorted((p for root in roots for p in root.rglob('*') if p.is_file() and p.suffix in {'.ts','.tsx','.vue','.js','.mjs'} and not p.name.endswith(('.spec.ts','.test.ts'))),key=lambda p:p.as_posix())
patterns={
  'sample_identity':r'600519|本机公式B|本机公式C|本机公式A\s*MACD|2025[-/]03[-/]12|2026[-/]01[-/]29|2026[-/]12[-/]01',
  'sample_shape':r'(?<!\d)(?:420|520)(?!\d)',
  'private_file_and_hash':r'FormulaSamples|M9_NATIVE|M9_COMPARE_WITNESS|5c468427|750bd635|ab744e1d|ce148938|zx-daily-1936',
  'sample_values':r'189[_,]?534\.(?:4(?:0|1)?)|18[_,]?953[_,]?440|46[_,]?908\.81(?:6)?|-0\.38366699',
}
hits={k:[] for k in patterns}; manifest=sha256()
for path in paths:
    raw=path.read_bytes(); file=path.as_posix(); manifest.update(f'{file}:{sha256(raw).hexdigest()}\n'.encode('utf-8'))
    for i,line in enumerate(raw.decode('utf-8-sig').splitlines(),1):
        for label,regex in patterns.items():
            matched=re.search(regex,line,re.I)
            if matched: hits[label].append(dict(path=file,line=i,token=matched.group(0)))
critical=['web/src/formula-engine/interpreter/functions/math.ts','web/src/formula-engine/interpreter/Interpreter.ts','web/src/formula-engine/interpreter/Context.ts','web/src/formula-engine/interpreter/functions/kdjReference.ts','web/src/formula-engine/capabilities.ts','web/src/formula-engine/marketContext.ts','web/src/nativeExportComparison.ts','web/src/components/FormulaSettings.vue','server/src/formulas/data.ts','server/src/tdx/dayfile.ts','scripts/runtime/snapshot.ts','server/test/formula-engine/marketContext.test.ts']
print(json.dumps(dict(scope=[p.as_posix() for p in roots],files=len(paths),sourceDigest=manifest.hexdigest(),patterns=patterns,hits=hits,keyFiles={f:sha256(Path(f).read_bytes()).hexdigest() for f in critical}),ensure_ascii=False,indent=2))
