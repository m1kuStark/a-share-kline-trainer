# 公式迁移规则

[公式改写手册](formula-migration/SKILL.md) 是提供给外部聊天 AI 的规则源。[使用说明](formula-migration/PROMPT.md) 介绍怎样复制提示词和核对转换结果。

工作台随包读取规则正文，[提示词模块](../web/src/formulaMigrationPrompt.ts) 附上包版本、引擎函数名和可读取的本机财务编号。训练器不内置聊天服务，不自动上传或改写公式。

修改规则时先核对[公式规格](../docs/specs/formulas.md)与实际计算。保留可直接运行的示例，执行[规则契约测试](../server/test/formula-migration-prompt.test.ts)和[复制旅程](../e2e/formula-migration-prompt.spec.ts)，重新构建前端后再打包。仅改仓库里的文档不会更新已安装的版本。
