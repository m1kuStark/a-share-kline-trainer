# LIMIT-UP-START-01 随机模式涨停起点可选条件

```json
{
  "id": "LIMIT-UP-START-01",
  "title": "随机模式涨停起点可选条件",
  "owner": "integrator",
  "state": "review",
  "milestone": "M7",
  "base_commit": "8955525",
  "summary": "在随机模式创建页增加可选条件「涨停起点」：按板块涨停定义筛选最近 5 年事件，训练从涨停日 E 收盘开始，E 的下一交易日 S 只做可交易性校验；训练时长仍按用户选择的训练周期（月档或根数），不新增独立模式，不限制事件前可见 K 线。",
  "next_action": "按用户 2026-11-29 反馈（m06890）把起点改到涨停日 E 收盘，开盘+收盘时钟初始阶段也是 E 收盘；单测 17/17、e2e 2/2、build 通过，待复用门禁与新预览复核后合入 main。",
  "allowed_paths": [
    "docs/work-items/tasks/LIMIT-UP-START-01.md",
    "docs/verification/2026-11/LIMIT-UP-START-01/**",
    "docs/specs/training/rules.md",
    "docs/user/training-rules.md",
    "docs/proposals/limit-up-start-training.md",
    "docs/proposals/README.md",
    "docs/status.md",
    "docs/work-items/README.md",
    "server/src/train/limit-up.ts",
    "server/src/train/random-mode.ts",
    "server/src/train/engine.ts",
    "server/src/db.ts",
    "server/test/limit-up-start.test.ts",
    "web/src/api.ts",
    "web/src/views/Launcher.vue",
    "web/src/views/Training.vue",
    "e2e/limit-up-start.spec.ts"
  ],
  "depends_on": [],
  "docs_impact": {
    "update": [
      "docs/work-items/tasks/LIMIT-UP-START-01.md",
      "docs/verification/2026-11/LIMIT-UP-START-01/README.md",
      "docs/specs/training/rules.md",
      "docs/user/training-rules.md",
      "docs/proposals/limit-up-start-training.md",
      "docs/proposals/README.md",
      "docs/status.md",
      "docs/work-items/README.md"
    ],
    "reason": "新增用户可见的随机训练条件，需同步训练规格、用户说明、任务卡与验证记录。"
  },
  "verification_refs": [
    "docs/verification/2026-11/LIMIT-UP-START-01/README.md"
  ],
  "integration_ref": "d46fa4719f3a9b7ed24559b8856cf61b3d33252f",
  "acceptance_ref": null
}
```

## 范围与规则

- 用户 2026-11-28 拍板（m05102/m05526/m05529）：不新增独立模式，只做随机模式创建页的可选复选框；涨停定义按所在板（主板 10%、创业板 2020-08-24 后 20%、科创板 20%），筛选排除北交所与 ST/*ST/退。
- 事件 E：收盘等于涨停价、有成交、非权息日；连续板只取首板；E 可为一字板并标记。
- 起点为涨停日 E 收盘，E 为第 1 根；S=E+1 只做可交易性校验（有成交、非权息日、收盘未封板），不是起点。开盘+收盘时钟下初始阶段固定为 E 收盘（`current_phase='close'`），下一次推进才进入 S 开盘。训练时长按用户选择的 `window_months`/`window_bars`，窗口必须完整放下，不截短。
- 取样：最近 5 年、候选股票等概率，单股命中后随机取一个事件，最多尝试 400 只；事件前 20 根只是数据充分性过滤；空池 422。
- 持久化：`trainings.limit_up_start=1`，元信息 `limitUpStart:true`，训练页显示「涨停起点」徽标。

## 边界

- 不实现事件索引、事件均匀/单股上限 2、规则版本列、排行独立筛选；这些仍是 proposal 的后续项，当前按标签字段与会话 notes 记录。
- 本地数据只有 2 只股票时，测试依赖 300857 的历史涨停样本；真实全市场首次创建耗时未在安装包内实测。
- 未改动随机模式既有的遮蔽、时钟、费用与录像语义。
