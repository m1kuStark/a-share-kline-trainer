![A 股 K 线训练器 · 先做判断，再按空格](docs/user/images/next-bar.png)

**[下载 Windows x64 版](https://github.com/m1kuStark/a-share-kline-trainer/releases/latest)**　·　[38 秒演示（MP4）](https://github.com/m1kuStark/a-share-kline-trainer/releases/download/v1.4.0/Kline-v1.4.0-Next-Bar.mp4)　·　[使用指南](docs/user/README.md)　·　[更新记录](https://github.com/m1kuStark/a-share-kline-trainer/blob/main/CHANGELOG.md)

A 股 K 线训练器把行情停在过去的某一天。买入、卖出，还是再等等？按空格看下一根 K 线，练完再回放操作。

**v1.4.0 · 公式 IDE**　写一条主图或副图指标，校验、预览后带进训练。主图用灰带标出跳空缺口，价格回补多少，灰带就缩小多少。

![训练示例：日 K、成交量与 MACD，独立测试数据](docs/user/images/training-example.png)

本页介绍 **v1.4.0 源码**，实际可下载版本以发布页为准。

## 开始练习

1. **连接行情**。在通达信下载日线，打开训练器选择通达信根目录。ZIP 版完整解压后运行 `Start.cmd`。
2. **准备指标**。训练前打开「公式」，可试写 `MA5:MA(C,5),COLORYELLOW;`。迁移已有指标可复制 AI 转换提示词，请核对信号和图形。训练中不能编辑公式。
3. **选股练盘**。点选候选股票，确认日期和资金。按 `空格` 逐日推进，也可分开盘和收盘两步。按 `B` 买入、`S` 卖出，或设置条件单。

无需注册，安装包不含行情。更新软件和提交反馈需联网。仅供模拟练习，不接实盘，不提供投资建议。

## 使用与备份

- [安装配置](docs/user/install.md) · [桌面升级](docs/user/desktop-upgrade.md) · [交易规则](docs/user/training-rules.md)
- [图表与画线](docs/user/chart-analysis.md) · [均线设置](docs/user/ma-settings.md) · [历史成绩](docs/user/training-history.md)
- [训练录像](docs/user/recording.md) · [数据备份](docs/user/README.md#数据存放在哪里如何备份)：升级前单独导出录像，复制数据库不会备份录像。

## 从源码运行

需要 Node 24 与 npm 10+。[构建状态](https://github.com/m1kuStark/a-share-kline-trainer/actions/workflows/check.yml)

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
- [常见问题](docs/user/troubleshooting.md) · [应用内反馈](docs/user/diagnostics.md) · [公开提问](https://github.com/m1kuStark/a-share-kline-trainer/issues/new/choose)。请勿附上隐私信息或私有公式。

## 许可证

项目原创代码以 [MIT](LICENSE) 发布，第三方组件及权息解码表的来源、授权现状见[第三方声明](THIRD-PARTY-NOTICES.md)。通达信软件及其数据文件由使用者自行提供、只读使用。
