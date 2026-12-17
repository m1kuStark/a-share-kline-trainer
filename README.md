# A股K线训练器（kline-trainer）

用本机通达信日线练习看盘、下单、画线和复盘。

本页介绍 **v1.4.0 源码**，实际可下载版本以发布页为准。

[Windows 发布页](https://github.com/m1kuStark/a-share-kline-trainer/releases/latest) · [使用指南](docs/user/README.md) · [更新记录](https://github.com/m1kuStark/a-share-kline-trainer/blob/main/CHANGELOG.md) · [公开反馈](https://github.com/m1kuStark/a-share-kline-trainer/issues/new/choose)

[![Source checks](https://github.com/m1kuStark/a-share-kline-trainer/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/m1kuStark/a-share-kline-trainer/actions/workflows/check.yml)

仅供模拟练习，不接实盘，不提供投资建议。

![训练界面，使用独立测试数据](docs/user/images/training-example.png)

## 快速开始（Windows）

1. 用通达信下载日线。安装 Windows 版，无需账号。ZIP 版完整解压后运行 `Start.cmd`。
2. 在「连接通达信」中选择安装根目录。行情取自本机，安装包不含行情。检查更新需联网。
3. 在侧栏「公式」编写、校验、选股预览并保存自定义指标。可复制 AI 转换提示词；不同软件的计算和数据可能不同，使用前请核对结果。训练中不能编辑公式。
4. 在股票候选里点选一只，选好周期和资金，再开始训练。按空格逐日或分开盘、收盘推进，B / S 买卖。规则在开局时确定。

## 按需查阅

| 想做什么 | 从哪里开始 |
|---|---|
| 配置目录、安装或迁移 | [安装与配置](docs/user/install.md) · [桌面升级](docs/user/desktop-upgrade.md) |
| 跟着实操、练习下单 | [用户指南](docs/user/README.md) · [交易规则与费用](docs/user/training-rules.md) |
| 看缺口、量价差、调指标配色 | [图表操作](docs/user/chart-analysis.md) · [均线设置](docs/user/ma-settings.md) |
| 复盘或换电脑 | [历史成绩单](docs/user/training-history.md) · [训练录像](docs/user/recording.md) · [备份训练与录像](docs/user/README.md#数据存放在哪里如何备份) |
| 反馈问题 | [诊断与反馈](docs/user/diagnostics.md)：侧栏「反馈」。若选「保存并复制」，还需发邮件 |

升级前请单独导出录像，复制数据库不会备份浏览器中的录像。

## 从源码运行

需要 Node 24 与 npm 10+：

```powershell
npm ci
npm run build
# 开发时指定独立数据库，避免写入桌面版数据
$env:TRAINER_DB = Join-Path $env:TEMP ('trainer-dev-' + [guid]::NewGuid() + '.sqlite')
npm start
```

只监听 `127.0.0.1`。可设置 `TDX_ROOT` 与 `PORT`。

## 参与与反馈

- 贡献代码或文档：[CONTRIBUTING.md](CONTRIBUTING.md)
- 安全问题请勿在公开 Issue 中描述，走 [SECURITY.md](SECURITY.md) 的渠道
- 使用问题先查[常见问题](docs/user/troubleshooting.md)；反馈时不要附个人交易数据

## 许可证

项目原创代码以 [MIT](LICENSE) 发布，第三方组件及权息解码表的来源、授权现状见[第三方声明](THIRD-PARTY-NOTICES.md)。通达信软件及其数据文件由使用者自行提供、只读使用。
