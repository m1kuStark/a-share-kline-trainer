# 新手引导交互稿：分工与落点

> 历史七步稿。以下状态及待办仅指当时的实现；现行行为与复测入口见[分章实操](onboarding-tour.md)和[浏览器旅程](../../e2e/README.md)。

当时状态：落点已实现（任务 NEXT-ONBOARDING-IMPL-01，2026-12-12）；实现位于 `web/src/onboarding/`、`web/src/components/Onboarding*.vue` 与 `web/src/App.vue`。与原七步与仲裁稿同一份交互稿的分册。本册给分工与落点建议，不改产品代码；验收与风险见[验收与风险](onboarding-tour-acceptance.md)。

## 一、与 A 路「关于页使用说明」的分工

A 路已实现：关于页 `about-entry-actions` 两个按钮「更新日志」「使用说明」，训练进行中禁用；`UsageHelpDialog` 是静态手册，`WhatsNewDialog` 是版本变化。本引导只做第一次现场演示和重看。

| 入口/内容 | 负责 | 形态 | 训练中 |
|---|---|---|---|
| 关于页「使用说明」 | A 路 | 静态手册，完整规则/快捷键 | 禁用 |
| 关于页「更新日志」 | A 路 | 版本变化，桌面通道自动弹一次 | 不自动弹，按钮禁用 |
| 关于页「新手引导」 | 本稿 | 重看七步（训练步骤用静态版） | 禁用 |
| 首启 A 段 | 本稿 | 现场高亮真实控件 | 不出现 |
| 首训 B 段 | 本稿 | 状态条任务提示＋非模态卡片 | 仅此形态 |

规则：

1. **一个按钮组**：实现时只在 A 路已有按钮组加第三个「新手引导」，不新建设置分栏、不在侧栏加「帮助」；避免两套入口。
2. **文案分工**：引导每步≤2 句，只讲「现在做什么」；费用、T+1、全部快捷键、画线工具细节留在使用说明。两边不复制长文：改规则改使用说明，改首次路径改引导。
3. **首次启动优先级**：A 段 > whats-new。干净首启时 whats-new 不在同一次启动弹；A 段完成/跳过后，下次启动再按 A 路规则弹。老用户没有 A 段，whats-new 行为不变。A 路的 `shouldAutoShowWhatsNew` 需追加「引导待完成」守卫；若 A 路合入时没有，则在 `App.vue` 调用点加。
4. **互斥**：引导/重看进行中，打开使用说明或更新日志 → 引导暂停并隐藏，关闭后回原步；两者打开时引导不自动启动。
5. **不出现两套引导**：不再做第二个 tour，不在使用说明里重复交互演示；使用说明只提供文字和入口，引导只做现场演示。
6. **训练中禁用**：重看按钮与 A 路两个按钮共用 `trainingInProgress`；A 路那句「训练进行中不能查看更新日志与使用说明」扩展为「与新手引导」，或三按钮共用一条 note。

## 二、落点建议（只建议，不改代码）

### 新增文件

- `web/src/onboarding/tourSteps.ts`：七步纯定义（id、A/B 段、目标选择器、文案、完成事件、可选条件）。无 Vue 依赖，便于单测。
- `web/src/onboarding/onboardingState.ts`：seen 键、首启资格、状态机、老用户判定；纯函数＋响应式引用，不依赖组件。
- `web/src/components/OnboardingTour.vue`：A 段遮罩＋共享卡片；props `mode: 'first-run' | 'replay'`、`stepId`；emits `advance`/`complete`/`skip`。
- `web/src/components/OnboardingTaskHint.vue`：B 段状态条提示＋非模态卡片；props `current`、`done`、`skipped`；emits `open`/`complete`/`skip`。
- 可选 `web/src/components/OnboardingCard.vue`：A/B 共用卡片壳，统一视觉、焦点和按钮。
- 测试：`server/test/onboarding-contract.test.ts`（源码契约）、`server/test/onboarding-state.test.ts`（纯函数；沿用 `frontend-contract` 的提取执行方式）或按现有 vitest 配置直接 import 纯模块。

### 挂载与数据流

- **A 段**：挂在 `App.vue` `main` 之外、`WhatsNewDialog`/`UsageHelpDialog` 旁；只在 `view === 'launcher'` 运行。资格判定放在 `reloadEnv()` 与历史检查之后；历史检查复用迁移向导那次 `/api/trainings/history?limit=1` 的结果，避免重复请求。
- **B 段**：挂在 `Training.vue`；提示替换 `.status-strip` 里的 `.shortcut-hint`，卡片 `Teleport to="body"` 固定定位。完成钩子放在 `advance()`、`trade()`、`onDrawingsChange`、`settle()/settledView`、`openRecording()` 成功之后；不要在模板里猜状态。
- **重看**：`TrainingSettings.vue` 关于页第三个按钮 emit `open-onboarding-tour`，`App.vue` 以 `replay` 模式打开 A 段；第 7 步由 `App.openRecording()` 成功标记。
- **存储**：`trainer.onboarding.seen='1'`；可选 `trainer.onboarding.version='1'`；动效 `trainer_tour_motion='1'|'0'`。不写服务端、不写训练库。
- **老用户判定**：历史 `total > 0`、有录像、或迁移完成 → 老用户；seen 缺失也静默写 seen，不自动。迁移向导打开时等待：`@completed` → 老用户；未完成关闭 → 按新用户处理，启动 A 段。
- **多窗口**：沿用 `lifecycleIdentity`/窗口键只选一个窗口自动启动；实现成本高时至少只让有焦点的窗口启动，完成时写 seen。B 段只跟随有训练的那个窗口。

### 锚点落点（基线 `ec3070f1` 行号；A 路合入后 App.vue/TrainingSettings.vue 会位移）

| `data-tour` | 文件 | 大致位置 | 备注 |
|---|---|---|---|
| `tdx-connect` | `web/src/App.vue` | 顶栏 `top-actions` 的 launcher 分支，约 838–861 | 「连接通达信」「重新连接」两个条件按钮共用；同一时刻只一个可见 |
| `replay-entry` | `web/src/App.vue` | 左侧导航「录像」按钮，约 813 | `showLibrary` |
| `launcher-form` | `web/src/views/Launcher.vue` | `<section class="launcher-form">`，约 655–880 | 含模式、股票、周期、起始日 |
| `launcher-start` | `web/src/views/Launcher.vue` | `.submit-button`，约 865 | 卡片箭头指向 |
| `training-advance` | `web/src/views/Training.vue` | `.advance-button`，约 1522 | |
| `training-draw` | `web/src/views/Training.vue` | `.draw-toolbar-toggle`，约 1519 | 比悬浮工具条稳定 |
| `training-end` | `web/src/views/Training.vue` | 「提前结算」按钮，约 1524 | |
| `training-trade` | `web/src/views/Training.vue` | `.trade-actions`，约 1622 | 买入/卖出按钮容器 |
| `settle-report` | `web/src/views/Training.vue` | `v-else-if="settledView"` 的 `.settle-panel`，约 1754 | |
| `replay-play` | `web/src/components/RecordingLibrary.vue` | 本机条目 `.recording-history-open`，约 514 | |
| `about-tour-replay` | `web/src/components/TrainingSettings.vue` | A 路 `about-entry-actions`，约 1428 | 第三个按钮；A 路合入后再加 |

锚点纪律：加在真实可见控件上，不包一层改变布局的容器；同一 id 在页面上唯一；目标缺失或 0×0 时退回居中卡片，不画 0×0 高亮。`data-tour` 只作契约，不绑定 `data-testid`。

### 层级与定位

- A 段 overlay 用 z-index 85（高于结算 80，低于设置/退出 90）；B 段卡片 65（高于划线工具 60，低于结算 80、报表 70）。toast 130、确认框 140 在引导之上，引导必须让位。实现时可在 `tokens.css` 增 `--z-onboarding-overlay`/`--z-onboarding-card`。
- A 段压暗层 `pointer-events:none`，卡片和目标可交互，不做焦点陷阱。B 段卡片无 backdrop、无 `pointer` 拦截。
- 卡片定位：A 段目标右侧/左侧，距视口≥16px，目标在下半屏时放上方；B 段在任务条下方，允许短暂覆盖 K 线空白区，但避开价格轴（右 64px）、时间轴（底 28px）、窗格图例、十字光标读数、当前取点/成交标记、toast。无安全矩形时退回状态条上方居中卡片；再不行只保留任务条文案，不开卡片。

### 动效

- 新增应用内偏好 `trainer_tour_motion`，默认开；在现有「动画效果」分栏（`TrainingSettings.vue` 约 1345，A/B 路也动这个文件，需协调）平铺「引导过渡动效」。
- **不读系统 `prefers-reduced-motion`**：`web/src/appSettings.ts:202` 已记录用户唯一真实环境该信号恒为 true，按它会永久关掉动效。只认应用开关，沿用 `appOdoMotion` 的读写模式。
- 动效规格：160–200ms ease-out 淡入/位移；高亮环一次性 600ms 淡入；不弹跳、不循环、不做视差。关闭时全部即时、静态高亮环。

### 焦点、读屏与降级

- A 段打开移焦到卡片，关闭还焦点到触发元素；B 段卡片 `role="dialog" aria-modal="false"`，打开移焦，Esc 还焦点到任务条；无焦点陷阱。
- A 段每步播报「新手引导 第 N 步，共 7 步」；B 段只在展开/完成时播报，避免频繁打断。
- 若评审认为「状态条提示也算弹」，B 段只在重看模式用居中卡片展示，训练中完全不出现；七步定义与文案不变。
