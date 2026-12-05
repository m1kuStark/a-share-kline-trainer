# 复跑入口（在候选工作树根执行）

```powershell
$v = 'docs/verification/2026-12/M9-LANGUAGE-01'
$sample = "$env:LOCALAPPDATA\KLineTrainer\FormulaSamples\2026-12-01-M9"
node --import tsx docs/verification/2026-12/M9-DIALECT-01/terminal-library/probe.mjs $sample
node --import tsx "$v/capability-probe.mjs" $sample
node "$v/mutations.cjs"
node --import tsx "$v/macd-warmup.mjs" $sample | Set-Content -Encoding utf8NoBOM "$v/macd-warmup.json"
py -3 "$v/render-warmup.py"
npm run journey -- e2e/formula-language.spec.ts --retries=0
```

私人目录只读。原始公式文本不会出现在诊断、能力报告或暖机图的数据文件中。源码、候选包、用户验收与公开发布仍是四件事。

[验证摘要](README.md)
