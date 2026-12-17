import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { erase } from '../operations.mjs'
import { sandbox, start } from './lab.mjs'

const report = () => ({ requestId: randomUUID(), message: '虚构反馈：缩放图表后希望恢复位置。🐾' })
async function post(lab, body, expected) {
  const res = await fetch(lab.endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body),
  })
  assert.equal(res.status, expected)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.match(res.headers.get('content-type'), /^application\/json(?:\s*;|$)/i)
  const result = await res.json()
  if (expected === 200) {
    assert.deepEqual(result, { requestId: body.requestId, receipt: result.receipt })
    assert.match(result.receipt, /^FB-[A-F0-9]{16}$/)
  } else assert.deepEqual(result, {})
  return result.receipt
}

const minutesAgo = n => new Date(Date.now() - n * 60_000).toISOString()

test('同号并发与重启后只有一个持久回执，异文不覆盖', async t => {
  const persist = await sandbox(t)
  const lab = await start(t, { persist })
  const msg = report()
  const ids = await Promise.all(Array.from({ length: 16 }, () => post(lab, msg, 200)))
  assert.equal(new Set(ids).size, 1)
  assert.equal((await lab.rows()).length, 1)
  await lab.close()
  const restarted = await start(t, { persist })
  assert.equal((await restarted.rows()).length, 1)
  assert.equal(await post(restarted, msg, 200), ids[0])
  await post(restarted, { ...msg, message: '另一段虚构文字' }, 409)
  const [saved] = await restarted.rows()
  assert.equal(saved.message, msg.message)
  assert.equal(saved.receipt, ids[0])
  assert.equal(saved.delivery, 'pending')
  assert.equal(saved.issue_no, null)
})

test('并发新件遵守滚动分钟与日限额且满额可重取回执', async t => {
  const lab = await start(t, { config: { FEEDBACK_PER_MINUTE: '3', FEEDBACK_PER_DAY: '4' } })
  const original = report()
  const id = await post(lab, original, 200)
  async function burst(available) {
    const results = await Promise.all(Array.from({ length: 24 }, async () => {
      const res = await fetch(lab.endpoint, { method: 'POST', body: JSON.stringify(report()), headers: { 'Content-Type': 'application/json' } })
      const parsed = await res.json()
      if (res.status === 429) assert.deepEqual(parsed, {})
      else { assert.equal(res.status, 200); assert.match(parsed.receipt, /^FB-[0-9A-F]{16}$/) }
      return res.status
    }))
    assert.equal(results.filter(n => n === 200).length, available)
    assert.equal(results.filter(n => n === 429).length, 24 - available)
    assert.equal(await post(lab, original, 200), id)
    await post(lab, { ...original, message: '同号改文' }, 409)
  }
  await burst(2)
  assert.equal((await lab.rows()).length, 3)
  await lab.one('UPDATE feedback_inbox SET created_at=?1', [minutesAgo(2)])
  await burst(1)
  assert.equal((await lab.rows()).length, 4)
  await lab.one('UPDATE feedback_inbox SET created_at=?1 WHERE receipt=?2', [minutesAgo(1441), id])
  await burst(1)
  assert.equal((await lab.rows()).length, 5)
})

test('滚动分钟与日限额不随自然分界重置，过窗才放行', async t => {
  for (const [period, inside, outside, config] of [
    [60_000, 45_000, 75_000, { FEEDBACK_PER_MINUTE: '1' }],
    [86_400_000, 23 * 3_600_000, 25 * 3_600_000, { FEEDBACK_PER_DAY: '1' }],
  ]) {
    const lab = await start(t, { config })
    await post(lab, report(), 200)
    const stamp = time => lab.one('UPDATE feedback_inbox SET created_at=?1', [new Date(time).toISOString()])
    await stamp(Date.now() - inside)
    await post(lab, report(), 429)
    // End of the preceding UTC minute/day is still inside the rolling window.
    // Avoid racing the next clock boundary if it is imminent.
    const remaining = period - Date.now() % period
    if (remaining < 4_000) await delay(remaining + 10)
    await stamp(Math.floor(Date.now() / period) * period - 1)
    await post(lab, report(), 429)
    await stamp(Date.now() - outside)
    await post(lab, report(), 200)
    assert.equal((await lab.rows()).length, 2)
    await lab.close()
  }
})

test('只收指定路径和字段，正文上限与数据库写失败不误报', async t => {
  const lab = await start(t)
  const data = report()
  const send = (body, suffix = '') => fetch(lab.endpoint + suffix, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body,
  })
  const raw = JSON.stringify(data)
  for (const suffix of ['/inbox', '?more=1']) assert.equal((await send(raw, suffix)).status, 404)
  const malformed = Buffer.from(raw)
  malformed[malformed.indexOf('虚')] = 0xff
  assert.equal((await send(malformed)).status, 400)
  assert.equal((await fetch(lab.endpoint)).status, 405)
  assert.equal((await fetch(lab.endpoint + '/inbox')).status, 404)
  assert.equal((await fetch(lab.endpoint, { method: 'POST', body: '{}' })).status, 415)
  for (const body of [{ ...data, extra: 1 }, { ...data, requestId: 'x' }, { ...data, message: ' ' },
    { ...data, message: '\ud800' }, { ...data, message: '猫'.repeat(1999) + '🐾' }]) await post(lab, body, 400)
  await post(lab, { ...data, message: '猫'.repeat(5500) }, 413)
  const chunks = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(16000)); c.enqueue(new Uint8Array(385)); c.close() } })
  const res = await fetch(lab.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: chunks, duplex: 'half' })
  assert.equal(res.status, 413)
  assert.equal((await lab.rows()).length, 0)
  const exact = raw + ' '.repeat(16_384 - Buffer.byteLength(raw))
  assert.equal((await send(exact)).status, 200)
  await post(lab, { ...report(), message: '🐾'.repeat(1000) }, 200)
  await lab.db.prepare("CREATE TRIGGER fail_insert BEFORE INSERT ON feedback_inbox BEGIN SELECT RAISE(ABORT,'private error'); END").run()
  await post(lab, report(), 503)
  assert.equal((await lab.rows()).length, 2)
})

test('停收或缺失运行参数不得写入', async t => {
  const enabled = await start(t)
  await post(enabled, report(), 200)
  await enabled.close()
  for (const config of [{ FEEDBACK_ENABLED: '0' }, { FEEDBACK_PER_MINUTE: undefined },
    { FEEDBACK_PER_DAY: '0' }, { FEEDBACK_RETENTION_DAYS: undefined }]) {
    const lab = await start(t, { config })
    await post(lab, report(), 503)
    assert.equal((await lab.rows()).length, 0)
    await lab.close()
  }
})

test('私仓故障不阻断收件，定时只发编号，未确认不重发', async t => {
  const issues = [], requests = []
  let mode = 'offline'
  const github = async req => {
    requests.push(req.method)
    if (mode === 'offline') return new Response(null, { status: 503 })
    if (req.method === 'GET') return Response.json({ private: mode !== 'public', archived: false, has_issues: true, full_name: 'fixture/inbox' })
    issues.push(await req.json())
    return mode === 'lost' ? new Response(null, { status: 502 }) : Response.json({ number: 19 })
  }
  const lab = await start(t, { config: { FEEDBACK_NOTIFY: '1' }, github })
  const original = report()
  const id = await post(lab, original, 200)
  assert.deepEqual(requests, [])
  for (mode of ['offline', 'public']) {
    assert.equal(await lab.tick(), 'exception')
    assert.equal((await lab.rows())[0].delivery, 'pending')
    assert.equal(await post(lab, original, 200), id)
    assert.equal(issues.length, 0)
  }
  mode = 'lost'
  assert.equal(await lab.tick(), 'ok')
  assert.equal((await lab.rows())[0].delivery, 'review')
  assert.equal(await lab.tick(), 'ok')
  mode = 'ok'
  const next = await post(lab, report(), 200)
  await Promise.all([lab.tick(), lab.tick()])
  assert.deepEqual(issues, [id, next].map(receipt => ({ owner: 'fixture', repo: 'inbox', title: '训练器反馈 ' + receipt, body: '请在反馈收件箱按编号查看。' })))
  assert.deepEqual(await lab.one('SELECT delivery,issue_no FROM feedback_inbox WHERE receipt=?1', [next]), { delivery: 'sent', issue_no: 19 })
  assert.equal((await lab.one('SELECT delivery FROM feedback_inbox WHERE receipt=?1', [id])).delivery, 'review')
})

test('停收停通知仍按三十天边界清理，管理员可按号删除', async t => {
  const lab = await start(t, { config: { FEEDBACK_ENABLED: '0', FEEDBACK_NOTIFY: '0' } })
  const now = Date.UTC(2026, 11, 15, 12)
  const cutoff = now - 30 * 86_400_000
  const ids = ['FB-1111111111111111', 'FB-2222222222222222', 'FB-3333333333333333', 'FB-4444444444444444']
  for (const [i, id] of ids.entries()) {
    await lab.one('INSERT INTO feedback_inbox (request_id,receipt,message,created_at,delivery) VALUES (?,?,?,?,?)',
      [randomUUID(), id, '虚构历史数据' + i, new Date(cutoff + i - 1).toISOString(), ['sent', 'review', 'pending', 'pending'][i]])
  }
  assert.equal(await lab.tick(now), 'ok')
  const remaining = await lab.rows()
  assert.deepEqual(remaining.map(x => x.receipt), ids.slice(2))
  assert.equal(await erase(lab.one, ids[2]), true)
  assert.deepEqual(await lab.rows(), [remaining[1]])
  assert.equal(await erase(lab.one, ids[2]), false)
  assert.equal(await erase(lab.one, 'FB-5555555555555555'), false)
  assert.deepEqual(await lab.rows(), [remaining[1]])
})
