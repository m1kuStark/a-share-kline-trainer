# 第二批采样：上市依据与终端原表分开记录

2026-12-03（上海）。候选工作树 `task/M9-ACCEPT-HOLD`，HEAD `d7cf295990f27df273f2514382bb40a838c9db1c`。此处核对交易所、上市首日和冻结输入，不是终端指标对照结果。

| 采样项目 | 公开记录中的市场、日期 | 来自哪里 |
|---|---|---|
| 月线 `002475` 立讯精密 | 深交所，2010-09-15 | [深交所上市交易公告](https://www.szse.cn/disclosure/notice/company/t20100913_508517.html) |
| 月线 `605180` 华生科技 | 上交所，2021-04-30；上市首日开、高、低、收均为 32.23 | [上证统计月报 2021 年 4 月，证券上市表，605180 行](https://star.sse.com.cn/aboutus/publication/monthly/documents/c/10061126/files/b7af8896606a4e069b543eb176dcef15.pdf#page=28) |
| 日线 `601091` 沈鼓集团 | 上交所主板，2026-09-17 | [发行人主板上市提示性公告，第一节](https://static.cninfo.com.cn/finalpage/2026-09-16/1225566488.PDF#page=1) |
| 日线 `001246` 力勤资源 | 深交所主板，2026-09-30 | [发行人上市公告书，公司股票上市的相关信息](https://static.cninfo.com.cn/finalpage/2026-09-29/1225586094.PDF#page=14) |
| 日线 `920285` 远大健科 | 北交所，2026-10-23 | [北交所上市当日报道](https://www.bse.cn/issue_report_meeting/200029642.html) |

冻结文件回读（`logs/capture-listing-frozen-inputs.out`）（命令、输入和输出指纹见 gate 收据（`gates.jsonl`） 的 `capture-listing-frozen-inputs`）：五份副本的 SHA-256、文件大小及首末交易日期均与预登记（`logs/capture-offline-only.out`）一致。逐份对照上表，文件首日等于相应市场的上市日。华生科技的上市日是 4 月最后一天，冻结首根解出的四个价格都是 3223 分，与上交所的首日记录吻合；这确认了不复权首月确实平价，**不能据此填写 K、D、J 或断言终端从首月起算**。

## 后续取得状态（2026-12-03 晚）

本批五份终端原表已全部取得：`002475`、`605180` 的不复权月线，以及 `601091`、`001246`、`920285` 的不复权日线。月表判定见[月线核验](month-intake.md)，日表十列回放见[修后总览](README.md)。下面的“仍缺什么”保留当时的历史状态，不代表当前仍缺原件。

## 当时仍缺什么（历史）

用户确认已登录后重试，`TdxW.exe` 进程在已知安装路径运行。Computer Use 在 `list_apps()` 返回 `Computer Use native pipe is unavailable: failed to connect native pipe: 系统找不到指定的文件。 (os error 2)`；等待后重试、重置 JavaScript 会话再试仍为同一错误。没有向通达信窗口发送输入，没有重启或请求验证码。本批 `originals/` 和本机通达信 `T0002/export/` 均未发现文件。离线回读与交易所公告不能充作终端原件。

先导出一份即可：立讯精密 → 月线 → 不复权 → 内置 KDJ(9,3,3) → 当前屏幕数据导出，选覆盖完整历史的制表符文本。保留题头、时间、开高低收、`KDJ.K/D/J`、空格和来源尾注，不经 Excel 另存。请留可见的实际版本、复权和参数依据（不含账号），起算日拿不准就记「未确认」。原件只进本机 `originals/`；在月表到手前，2019-03-29 的 K 没有终端结论。

回到[采样顺序与判定规则](capture-next.md)。
