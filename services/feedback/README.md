# 训练器反馈收件服务

本目录单独构建，不能打进桌面版。参考[产品规则](../../docs/specs/feedback.md)和[发布要求](../../docs/engineering/release.md)。

## Cloudflare Pages + Workers + D1（1.4.0）

[Pages 收件与定时维护](worker-lab/README.md)分开打包和部署。收件端仅接受指定主机上的提交；只读版本核验不等于收件测试。只有维护端持有 GitHub App 授权；两端使用同一个独立 D1。公开入口不等待 GitHub，不提供查看原文的接口。本版配置滚动 60 秒最多 5 条新反馈、24 小时最多 100 条，全库共享。维护端每 5 分钟清理保存满 30 天的正文并最多处理一条通知。下述 PostgreSQL 配置不能直接套用于 D1，两套后端不能同时为同一批反馈签发回执。

## PostgreSQL 备选：接收

- [index.js](index.js) 是 [CloudBase HTTP 事件](https://docs.cloudbase.net/service/access-cloud-function)入口 index.main；仅负责收件。依赖由本目录的锁文件固定，在本目录执行 `npm ci --ignore-scripts --omit=dev`。仅上传独立函数所需文件和生产依赖，不携带本机验证脚本或测试库。接收网关仅映射专用 POST 路径，传原始 JSON 字符串、Content-Type 和 httpMethod，不接收 Base64 或其他表单。需在独立测试环境核实网关保留状态码、响应头和原始 body，不返回二次包裹对象。
- 在隔离的持久 PostgreSQL 库，由管理员预先应用 [schema.sql](schema.sql)。服务端用受管环境配置 PGHOST、PGPORT、PGDATABASE、PGUSER 和凭据，校验 TLS；不向应用、仓库、工单或日志提供连接内容。不支持该连接方式时暂停部署。未设置时不得以临时文件假装收件。
- [inbox.mjs](inbox.mjs) 仅接受 requestId（小写 UUIDv4）、message（非空，最多 2000 个 UTF-16 单元），请求体上限 16 KiB。200 表示已落库，返回 requestId 和随机反馈编号。重复请求不改原文、编号或通知状态。400/405/413/415 拒收，409 为同号异文，存储异常返回 503，调用方按未确认处理。提交结果不包含用户正文。
- 收件开关 `FEEDBACK_ENABLED=1`。`FEEDBACK_RETENTION_DAYS`、`FEEDBACK_PER_MINUTE` 和 `FEEDBACK_PER_DAY` 均须为获批的正整数；缺失时停用，不能用默认值代替授权。新收件按库内最近 60 秒和 24 小时总量控制，超额 429。事务锁覆盖复用回执、计数和写入，提交完成才回执；同文同号在保留期内仍可取回。数据库总量不能替代网关流量限制和费用上限。
- 不在公网暴露列表、查询、修改或删除接口。启用前审定原文访问人员、保留期、删除及备份处理、限额与告警、限频与应急停用，关停网关和函数日志中的请求体采集。不要在已有更新源试验。

## PostgreSQL 备选：独立维护

[maintenance.js](maintenance.js) 的 `maintenance.main` 只绑定独立定时触发器，不接入 HTTP。每次先清理过期正文，再尝试通知一条记录。即使暂停接收或关闭通知，仍须按期运行清理。保存天数须与客户端告知相同；单独核对备份、日志和过期工单的处理方式。按峰值校核触发间隔与积压告警。本节为 PostgreSQL 备选路径，不是本版实际使用的定时服务。

- 维护端使用独立数据库权限。`FEEDBACK_NOTIFY=1` 才通知；`FEEDBACK_REPOSITORY` 仅接受经批准的 `owner/repo`。`FEEDBACK_APP_ID`、`FEEDBACK_INSTALLATION_ID`、`FEEDBACK_APP_PRIVATE_KEY` 仅由维护端的受管配置提供，绝不随训练器、收件入口或仓库分发。GitHub App 只安装于这一私有仓，使用 Issues 所需的最小权限。
- [operations.mjs](operations.mjs) 通过 [jobs.mjs](jobs.mjs) 调用 [notify.mjs](notify.mjs)，仓库须私有、启用 Issues、未归档且全名匹配。通知只含系统编号和固定文案，不传原文和请求号。获准接收者只在私有收件库按编号查阅原文。核实删除请求后，管理员用 `erase` 按编号删除主库记录；`purgeExpired` 按保存期清理，不替代备份处理。

## 通知状态（两种后端共用）

- pending：已收件未接管。仓库检查不通过，不取单。
- review：已接管，可能已创建，禁止盲目重试。管理员先按反馈编号核实是否建单，已有工单时核对所属仓、标题、编号后再补记（Node 端可用 `reconcile`，D1 见上文的维护说明）；确认未创建后才由管理员将状态恢复为 pending。
- sent：GitHub 已返回 Issue 号且已保存。不等于作者已读。

## 本机验证

[Workers 本地用例](worker-lab/README.md)以临时密钥和模拟 API 检查通知，禁止把测试依赖、模拟入口打进部署包。

[local.mjs](local.mjs) 只供测试端使用，独立 SQLite 运行同一份参数化 SQL。仓库根运行 npm test -- server/test/feedback-service.test.ts server/test/feedback-report.test.ts server/test/feedback-delivery.test.ts server/test/feedback-delivery-target.test.ts 和 npm run journey -- e2e/feedback-report.spec.ts --retries=0。只用虚构文本。临时库、模拟 GitHub、环回网络都不能证明云端可达。
