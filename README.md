# A股K线训练器（kline-trainer）

离线的A股K线逐日训练工具：读取你电脑里已有的通达信日线数据，逐日推进行情，练习判断、下单和画线，结束后查看这笔训练的成绩与复盘。界面为中文，K线红涨绿跌。当前版本 **v1.3.9**（2026-11-29 发布）。

[下载 Windows 版](https://github.com/m1kuStark/a-share-kline-trainer/releases/latest) · [使用指南](docs/user/README.md) · [反馈问题](https://github.com/m1kuStark/a-share-kline-trainer/issues/new/choose)

[![Source checks](https://github.com/m1kuStark/a-share-kline-trainer/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/m1kuStark/a-share-kline-trainer/actions/workflows/check.yml)

这是个人训练工具，不是券商交易软件，没有自动交易，也不提供投资建议。

![训练界面，使用独立测试数据](docs/user/images/training-example.png)

训练界面（独立测试数据示例）。

## 核心能力

- **逐日训练**：自选股票与区间（1M/3M/6M/1Y/2Y 或自定义起止），设定初始资金，空格推进；支持开盘/收盘两阶段训练时钟——开盘阶段只见开盘价，不泄露当天完整K线。T+1、整手100股、费用按本局规则快照执行，可提前结算或到期结算。
- **统一下单面板**：普通下单/条件单两个标签页共享百分比仓位与按股数买卖；普通单按当前阶段价成交，条件单**到价才触发**（方向按挂单时价格位置冻结），支持同时挂多笔、在途资金/持仓占用校验。条件单在开盘阶段按开盘价成交，限价有价格保护；收盘阶段限价按触发价、止损按收盘价成交，挂单理由与最近记录可查。
- **图表**：日/周/月周期，MA(25/60/144)、VOL、MACD，23种画线工具随训练保存；默认前复权显示，阶段价位线红涨绿跌。
- **录制与回放**：训练操作默认录制、可暂停；录像库按安装实例隔离，并将本机训练录像与导入的分享录像分栏展示；支持导出、导入、单条删除和按来源清理，导入录像不会混入本机训练记录。
- **本地诊断**：设置 → 关于与更新可复制诊断信息、打开操作日志目录；操作日志仅保存在本机（脱敏、不联网），用于反馈问题时确认与定位。
- **成绩与复盘**：结算历史、五档周期/自定义区间/行业/单股排行（总收益率、最大回撤、胜率、盈亏比、同期沪深300超额），浮窗成绩单含逐笔成交与权益曲线，可叠加上证指数、国证 2000 对比。
- **数据保存在本机**：只读取本机通达信的日线和权息文件，不联网下载行情，安装包不含市场数据。桌面安装版和桌面便携版默认共用 `%USERPROFILE%\.a-share-kline-trainer` 数据目录，程序升级后继续使用；旧 ZIP 版默认使用解压目录下的 `data`。录像还涉及浏览器存储，完整备份见[用户指南](docs/user/README.md#数据存放在哪里如何备份)。检查、下载软件更新时需要联网。
- **接入与设置**：首次接入通过 Windows 原生目录选择器确认通达信目录，校验通过后保存并连接；训练默认资金/复权/费用/T+1、自动检查偏好、快捷键自定义；设置按"默认设置、偏好设置、数据目录"分栏。

## 快速开始（Windows）

1. 到 [Releases](https://github.com/m1kuStark/a-share-kline-trainer/releases) 下载最新版安装器 `kline-trainer-desktop-setup-v<版本>-windows-x64.exe`，运行并完成安装。安装包自带运行环境，**无需安装 Node、npm 或 Python，无需账号**。
2. 从桌面或开始菜单打开「K线训练器」，按向导选择通达信安装目录。日线数据需先在通达信中下载。
3. 选股票、选区间、开始训练：空格推进下一日，B/S 买卖，`[` `]` 切换周期，Home 回到最新。

另有 ZIP 版作为免安装兜底，使用 `Start.cmd`，步骤见[安装与配置](docs/user/install.md)。v1.3.0 不再提供桌面便携 exe；从 v1.2.7 ZIP 版转到桌面版，请先看[迁移指引](docs/user/desktop-upgrade.md)。

程序只监听本机 `127.0.0.1`，不对外网开放。详细步骤与配置字段见[安装与配置](docs/user/install.md)。

## 文档

| 想了解 | 入口 |
|---|---|
| 日常使用、快捷键、数据备份与升级 | [用户指南](docs/user/README.md) |
| 下载安装、通达信目录配置、源码运行 | [安装与配置](docs/user/install.md) |
| 录制、回放与分享 | [录制说明](docs/user/recording.md) |
| 条件单撮合与训练时钟设计 | [设计文档](https://github.com/m1kuStark/a-share-kline-trainer/blob/main/docs/proposals/v0.4-training-clock-orders-notes.md) |
| 启动失败、找不到数据、端口占用等 | [常见问题](docs/user/troubleshooting.md) |

版本演进与各版本变更见 [CHANGELOG.md](https://github.com/m1kuStark/a-share-kline-trainer/blob/main/CHANGELOG.md)。

## 从源码运行

需要 Node 24 与 npm 10+：

```powershell
npm ci
npm run build
npm start
```

环境变量示例（PowerShell）：`$env:TDX_ROOT='D:\path\to\tdx'`、`$env:PORT='8787'`、`$env:TRAINER_DB='D:\data\trainer.sqlite'`。开发与测试说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 参与与反馈

- 贡献代码或文档：[CONTRIBUTING.md](CONTRIBUTING.md)
- 安全问题请勿在公开 Issue 中描述，走 [SECURITY.md](SECURITY.md) 的渠道
- 使用问题先查[常见问题](docs/user/troubleshooting.md)；反馈时不要附个人交易数据

## 许可证

项目原创代码以 [MIT](LICENSE) 发布，第三方组件及权息解码表的来源、授权现状见[第三方声明](THIRD-PARTY-NOTICES.md)。通达信软件及其数据文件由使用者自行提供、只读使用。
