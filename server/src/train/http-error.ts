// 训练域 HTTP 错误（含可选业务码与持久事实）。
// 独立模块：数据层/历史绑定需要抛出同一错误类型，但不能反向依赖训练引擎（避免循环导入）。

export interface HttpErrorFacts {
  [key: string]: unknown
}

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code?: string,
    /** 缺版/损坏等失败时随错误下发的持久事实（训练 id、代码、日期、快照 id），供前端原样展示。 */
    public facts?: HttpErrorFacts,
  ) {
    super(message)
  }
}
