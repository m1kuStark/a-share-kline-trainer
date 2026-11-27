# CHART-UX-04 · 四项返修验证

基线 `b8463f0`（CHART-UX-03 已合成成交点、右拖统计与价格尺）。本候选只处理维护者 2026-11-27 提出的四项返修：结算层压住画线工具栏、Web 端点无法保存通达信目录且不能更新日线、价格尺吸附未按整柱生效且缺少涨跌色、画线端点过大。尚未合并 main、打包或发布，也不代表用户验收。

## 四项返修与实现

| 用户要求 | 本候选行为 |
|---|---|
| 结算页出现后，左下角「常用工具」仍浮在结算层上 | `.settle-mask` 的层级统一为 80，高于悬浮画线工具栏 60、低于设置/退出 90；结算与提前结算共用该遮罩。命中测试在工具栏位置取 `elementFromPoint`，返回结算遮罩而非工具面板。 |
| Web 端点选不了数据目录，保存报 Host mismatch，也不能更新日线 | 监听成功后把运行时实际端口写回配置，`PORT=0` 时同源校验不再拿 `:0` 比较；隔离预览运行方式保存目录立即切换，清空股票目录与搜索缓存并重建数据状态，旧根的进行中目录扫描与刷新任务按代际作废，可直接「更新日线」。安装版仍走受控重启。 |
| 勾选吸附后端点不贴 OHLC，似乎只有拖动才吸附；参数框没有涨跌色 | 吸附横向覆盖当前柱整根宽度、纵向 10px；同像素并列取离已选价格最近的字段。开启吸附立即重算已选 A/B；关闭后已选价格与字段保留，不改价格，重新开启再按当前柱重算。`B−A` 与百分比按正负显示涨/跌色，零值中性。 |
| 画线端点太大、遮挡 K 线，要求按价格尺端点统一收小 | 普通画线端点常态 8px、选中 11px；多选锚点从 18px 收到 10px；黄芯白圈与线体颜色保留；端点的视觉尺寸与库内可拖拽命中半径同步缩小，多选的自绘锚点另有独立的 ±8px overlay 选择命中区。 |

## 实测记录

- **结算遮挡**：600519 提前结算后，结算弹层覆盖整页；在左下角工具面板原位置取点，命中 `.settle-mask`，不再命中 `.draw-toolbar`。截图 `settle-overlay.png`。
- **Host mismatch 与热切换**：最终预览进程 `run-86628dab-e6d1-4a25-922c-1a8f790d4dc9`，manifest 为 `"tdxHotSwitch": true`，地址 `http://127.0.0.1:3542`。保存第二份根返回 200、`applied: true` 与 `apply.reason = 已即时生效，无需重启`，`/api/env` 的 `stockCount` 从 2 变 1、`source` 保持 `saved-choice`，状态提示「已切换数据目录，请更新日线以建立新的数据基线」。恢复冻结快照后 `stockCount` 回到 2。
- **更新日线**：切换到第二份根后调用 `POST /api/data/refresh`，返回 202、taskId `ada1ccca-0496-47ea-b249-a66ade8d8049`；状态到 `updated`，消息「已完成首次数据扫描并建立基线：共 1 只股票，数据截至 2026-09-16」。恢复冻结快照后再次刷新，202、taskId `01923515-247f-464e-870d-c317ad9ca31a`，最终 `updated`（新增 2 只、移除 1 只，数据截至 2026-09-16），`/api/env` 显示 2 只股票。两份根都是冻结快照的副本，所以没有真实新增行情；这次结果证明请求确实执行并重建了基线。
- **价格尺吸附**：RULER-SNAP-OFFSET 把指针横向放在离柱中心不超过 2.5px、纵向上影线下方 4px / 下影线上方 4px 处，A 吸到最高价、B 吸到最低价，面板显示 `B−A -77.08 · -4.69%` 且为跌色；RULER-SNAP-RETRO 先自由取点、再开启吸附，A/B 立即重算为高/低，改成 B 高于 A 后转为涨色。截图 `ruler-snap-offset.png`、`ruler-snap-retro-down.png`、`ruler-snap-retro-up.png`。
- **画线端点**：普通端点 8px（选中 11px），多选锚点 10px；画斜线时端点不再盖住相邻 K 线，线体颜色仍保留。截图 `drawing-anchor-10px.png`。
- **数据目录界面**：设置里的「数据目录（通达信）」可选目录、保存成功并显示「已切换到新的通达信目录。」，不再出现 `HOST_MISMATCH`。截图 `data-directory-settings.png`、`data-directory-section.png`。

## 门禁

- `npm run typecheck:web` 退出 0；`npm run build` 退出 0。
- 最终定向服务端测试：`setup-onboarding` 18/18、`local-request-guard` 6/6、`price-ruler` 3/3、`catalog` 3/3、`adjustment-cache` 1/1、`data-refresh` 22/22，共 53/53 退出 0。`catalog` 与 `adjustment-cache` 新增「提交前发现数据根已变则整批作废、不写库」的用例；`data-refresh` 新增「invalidate 作废旧任务且不写旧根日志」；hot save-choice 断言 `applied: true` 与「已即时生效」原因；端口守卫断言运行时端口与监听端口一致，空 root 返回 400 而不是 403。
- `e2e/chart-analysis.spec.ts` 全量 19/19（`run-d128273a-6e90-4f58-9090-7a9b6eb8d8bd`，2.6 分钟）；`e2e/fill-marker.spec.ts` + `e2e/m3-round3.spec.ts` 7/7（`run-5888dfc4`）；`e2e/journey.spec.ts` Act4b 1/1（`run-c7dcd4ff-cb23-41a7-b1d2-0b0b92e44c72`）；新增 RULER-SNAP-OFFSET、RULER-SNAP-RETRO、SETTLE-OVERLAY、Act4b 定向 4/4（`run-ade53183`）。
- 全量 `npm test` 最终 1845/1846 通过、1 失败（job `pwsh-04d27360e0db4d2e`，513.03 秒）：唯一失败是 `runtime-isolation` 的「取消子进程」既有 Windows 进程树清理问题（`cleanup incomplete`、`Process tree ... was not confirmed terminated`），与本候选无关；本候选新增的 `data-refresh` 用例在全量中通过。
- `npm run docs:check` 退出 0，0 errors、203 warnings（既有长度提示）；`npm run docs:impact -- --base b8463f0 --task CHART-UX-04` 退出 0，0 errors、0 warnings，覆盖 45 个变更路径（其中 28 个运行代码/配置/测试路径）。

## 截图

均在 `docs/verification/2026-11/CHART-UX-04/`，1440×900 或对应局部裁图：

- `settle-overlay.png`：结算层压住悬浮工具栏。
- `data-directory-settings.png`、`data-directory-section.png`：目录保存成功、无 Host mismatch。
- `ruler-snap-offset.png`、`ruler-snap-retro-down.png`、`ruler-snap-retro-up.png`：整柱吸附、开启重算、涨跌色。
- `drawing-anchor-10px.png`：画线端点与多选锚点尺寸。

## 边界

- 只验证 1440×900、系统 Edge、冻结行情样本与隔离训练库；没有验证真实鼠标体感、其他 DPI、窄屏所有浮层位置或安装包。
- 日线更新验证的是隔离预览：第二份根是同一份快照的副本，所以结果是 unchanged；没有新增真实行情，也不联网下载。用户本机能否更新仍取决于通达信是否已下载新日线。
- `apply.available` 在热切换响应中为 false，原因是「已即时生效，无需重启」；客户端先看 `applied`，不会走重启轮询。若有进行中的训练，响应改为提示结束后再保存即可即时生效，并明确重启预览不会保留这次选择。
- CAL-ROLLING-02 与 REPLAY-FACTS-02 未并入本候选；没有新增 2027 年日历入口或年包。
- 全量测试的 1 个失败是既有的 Windows 子进程清理问题，不是本候选引入；没有把它当作通过项，也没有修改该测试的预期来掩盖。
