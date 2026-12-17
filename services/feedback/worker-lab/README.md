# Pages 收件与 Workers 定时维护（D1）

[回到收件服务](../README.md) · [收件和重试约定](../../../docs/specs/feedback.md)

## 在本机验证

测试不部署，不需要 Cloudflare 账户或 GitHub 凭据。本机验证使用 Node 24.15。先在训练器仓库根按锁文件安装开发依赖（打包用根目录的 esbuild），构建服务和网页，再进入本目录执行：

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run test:ui
```

`test:ui` 需要本机 Edge 和对应候选的 `server/dist`、`web/dist`。测试创建独立用户目录、合成行情和临时训练库。设置 `RELAY_EVIDENCE` 为新的测试输出目录可保留三张截图。不设置时只用临时目录。不要使用自己的训练库或真实反馈作为输入。

- [实验宿主](lab.mjs)用 Miniflare 启动 workerd，仅监听环回地址，禁用外部请求。每次建立本机 D1 测试库，复用[现有表结构](../schema.sql)。测试额度只是夹具，不能视为生产参数。
- [收件](relay.mjs)沿用 [inbox](../inbox.mjs) 的输入和回执规则。在 D1 的同一个 `batch` 里先按请求号和滚动额度做有条件的插入，再读取已提交或已存在的记录。不能拆成在 JS 里先查额度再写库的两个独立请求。接收端不持有通知客户端。
- [定时维护](scheduled.mjs)先清理到期记录，再处理最多一条通知。[本机简化夹具](simulated.mjs)只用于原有测试；[App 测试](github-app.test.mjs)用临时 RSA 密钥、独立公钥验签，拦截真实适配器发出的 HTTP 请求，模拟 GitHub 的各类回复。[Edge 测试](trainer.test.mjs)还核对页面收到的编号与模拟工单匹配。模拟外部响应不能证明 GitHub 已授权或发出提醒。

## 只构建，不部署

在本目录执行 `npm run bundle -- --out <新目录>`。请指定仓库外的空闲路径。已有目录会被拒绝，不要覆盖旧包。[构建器](bundle.mjs)分别核对依赖白名单，生成以下文件：

| 文件 | 用途 |
| --- | --- |
| `pages/_worker.js` | [Pages 高级模式](https://developers.cloudflare.com/pages/functions/advanced-mode/)的单文件入口；直接上传只选 `pages` 内的文件。用 ZIP 时根目录仅此文件，不套父目录。 |
| `maintenance/scheduled.mjs` | 单独部署为无公开路由的维护 Worker。不能出现在 Pages 上传目录。 |
| `manifest.json` | 本地留存两份文件的 SHA-256 和 Pages 构建标记，不随任一端上传。标记不包含维护端和运行配置。 |

`npm test` 包含[双包测试](bundle.test.mjs)，`npm run test:ui` 还用实际单文件和本机 D1 模拟先入库、后丢失响应的过程。重开面板用原文重试应取回同一编号，两次调度只发一次模拟工单。该测试不证明公网、正式库或真实提醒可用。

## 两个入口分开配置

两端本机测试基准为 `compatibility_date=2026-10-01` 与 `nodejs_compat`。只打包各自入口的依赖，不上传整个目录。共用一座专用 D1，绑定名 `DB`，建表见 [schema.sql](../schema.sql)。共享维护语句的占位符在 D1 入口转换为[有序参数](https://developers.cloudflare.com/d1/worker-api/prepared-statements/) `?1`、`?2`，绑定值始终单独传递。两端配置相同的 `FEEDBACK_RETENTION_DAYS`（正文 30 天）。禁用请求正文、授权头和第三方响应采集，不把私钥写进仓库、命令参数或诊断输出。

| 入口 | 只给该入口的配置 |
| --- | --- |
| [pages.mjs](pages.mjs) → [relay.mjs](relay.mjs) | `FEEDBACK_HOST` 是唯一正式项目主机名（如 `example-project.pages.dev`，不含协议、端口或路径）。仅 `POST /feedback` 能收件。`FEEDBACK_ENABLED=1` 才收件，`FEEDBACK_PER_MINUTE`、`FEEDBACK_PER_DAY` 必须是确认的正整数。不要绑定任何 GitHub 配置。 |
| [scheduled.mjs](scheduled.mjs) | 只绑定 [Cron](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/)，关闭公网路由和预览网址。`FEEDBACK_NOTIFY=1` 才通知，配置 `FEEDBACK_REPOSITORY`（大小写与仓库全名一致）、`FEEDBACK_REPOSITORY_ID`（数字 ID）、`FEEDBACK_APP_ID`，私钥 `FEEDBACK_APP_PRIVATE_KEY` 只放在该 Worker 的 [Secret](https://developers.cloudflare.com/workers/configuration/secrets/)。 |

[私有 App](https://docs.github.com/en/apps/using-github-apps/installing-your-own-github-app) 只安装在指定反馈仓，Issues 读写及必要的 Metadata 只读，不启用 Webhook 或用户 OAuth。安装时人工确认只选一个目标仓。运行时[通知适配器](github-app.mjs)根据目标仓寻找安装，拒绝全仓模式与额外权限，再按[单仓数字 ID 和 Issues 权限](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)请求临时授权。它能核实本次授权范围，不据此推断管理员是否还选中了其他仓。不会沿跳转发送请求。作者在反馈仓单独开启 Watch → Custom → Issues，并用授权的虚构样例验证提醒。

## 上线与停收核对

1. 获准后在独立项目的生产环境设置绑定和变量。预览环境不绑定正式库，不配置收件或通知权限。首次部署先设 `FEEDBACK_ENABLED=0`、`FEEDBACK_NOTIFY=0`。更改 [Pages 绑定](https://developers.cloudflare.com/pages/functions/bindings/) 后重新部署，用同一份源码和依赖核验。
2. 在本目录运行 `npm run bundle -- --check <项目名>.pages.dev off`。它只发一次 `GET /feedback`，不提交正文、不查库、不跟随跳转。`off` 要求 HTTP 503 和 `x-feedback-state: off`；获准开启后改用 `on`，要求 HTTP 405 和 `x-feedback-state: on`。两者均须匹配 `x-feedback-build` 和 `Cache-Control: no-store`。开关异常、数据库绑定或额度不合要求时不会收件；`invalid`、缺标记、旧版本、404 和超时都不能算核对通过。`off` 只证明开关明确关闭，不证明其余配置齐备。
3. 控制台部署成功、GET 核对通过、写库后收到编号、私仓建单、作者收到通知是不同的证据。版本或状态不符时先停止联调。获准后用虚构内容验证收件、重试、通知和删除，核实维护端的实际部署版本、库、调度和开关。
4. 停收设 `FEEDBACK_ENABLED=0`，重新部署并核对 `off`。停发通知另设 `FEEDBACK_NOTIFY=0`。排查时保留清理任务；恢复数据库备份后先重新执行已确认的删除和到期清理，核对已建工单，再决定是否恢复收件与通知。

## 运维和停用

- 收件与通知可分别将开关设为 0。停收或停通知后保留清理计划。出现故障先核对定时事件和待发队列；在取单前失败仍为 pending。每个触发最多处理一条，按间隔和日限额检查积压。以每五分钟一次为例，理论上每天 288 次，不能把它当作实际送达保证。
- 取单时原子改为 review。HTTP 201、仓库地址、标题与正整数工单号均匹配且写回成功才是 sent。review 由管理员按编号核对私仓，禁止盲重试或批量重置。只有确认对应 Issue 存在才按编号及 review 条件补记工单号；确认未创建、旧任务已结束后才可单条恢复 pending。没有证据时保留 review。
- 只有获准管理员可在受控 D1 控制台按完整反馈编号查阅或删除原文，不对外提供按号查询。先确认所在库和目标行；按号删除后复查。主库到期清理不等于即时清除平台备份、用户本地草稿或私仓里的编号。
- 正式启用还需确认数据接收地区、备份与删除说明、网关流量限制、配额和停用演练。先在隔离环境完成真实 App、唯一工单、通知、删除和网络可达性验证，再按[发布要求](../../../docs/engineering/release.md)审查客户端目标。
