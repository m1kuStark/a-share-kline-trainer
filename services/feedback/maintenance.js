// 独立定时函数，不绑定 HTTP 网关。任务参数不可经外部事件覆盖。
exports.main = async () => {
  const { one } = require('./postgres.js')
  const { deliver, purgeExpired } = await import('./operations.mjs')
  try {
    await purgeExpired(one, process.env)
    return { delivery: await deliver(one, process.env) }
  } catch {
    // 不把数据库、凭据、用户内容或第三方异常写入云日志。
    throw new Error('反馈维护任务未完成，请核对配置和收件状态')
  }
}
