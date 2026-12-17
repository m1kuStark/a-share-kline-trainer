import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkPages } from './bundle.mjs'
import { host, endpoint, pair, startPair } from './bundle-fixture.mjs'
import { issue, paths, payload } from './github-fixture.mjs'

test('Pages 只在指定主机接受请求，构建核对不写库且拒绝旧版本', async t => {
  const lab = await startPair(t)
  for (const url of [`https://build.${host}/feedback`, 'https://other-project.pages.dev/feedback',
    `http://${host}/feedback`, `https://${host}:444/feedback`, `${endpoint}?x=1`]) {
    assert.equal((await lab.send(payload(), url)).status, 404, url)
  }
  const result = await lab.probe()
  assert.equal(result.status, 405)
  assert.match(pair.revision, /^[0-9a-f]{24}$/)
  assert.equal(result.headers.get('x-feedback-build'), pair.revision)
  assert.equal(result.headers.get('cache-control'), 'no-store')
  assert.equal(await result.text(), '{}')
  checkPages(result, pair.revision, true)
  assert.throws(() => checkPages(result, 'f'.repeat(24), true))
  assert.throws(() => checkPages(result, pair.revision, false))
  assert.throws(() => checkPages(new Response(null, { status: 404 }), pair.revision, true))
  assert.deepEqual(await lab.rows(), [])
  assert.deepEqual(lab.api.calls, [])
})

test('缺少正式主机或关闭收件时不受理，维护端仍可清理', async t => {
  const missing = await startPair(t, { FEEDBACK_HOST: undefined })
  assert.equal((await missing.send(payload())).status, 404)
  assert.deepEqual(await missing.rows(), [])
  const invalid = await startPair(t, { FEEDBACK_RETENTION_DAYS: '31' })
  const invalidProbe = await invalid.probe()
  assert.equal(invalidProbe.status, 503)
  assert.throws(() => checkPages(invalidProbe, pair.revision, false), /mismatch/)
  assert.throws(() => checkPages(invalidProbe, pair.revision, true), /mismatch/)
  assert.equal((await invalid.send(payload())).status, 503)
  assert.deepEqual(await invalid.rows(), [])
  const off = await startPair(t, { FEEDBACK_ENABLED: '0' })
  const probe = await off.probe()
  checkPages(probe, pair.revision, false)
  assert.throws(() => checkPages(probe, pair.revision, true), /mismatch/)
  assert.equal((await off.send(payload())).status, 503)
  assert.deepEqual(await off.rows(), [])
  await off.db.prepare('INSERT INTO feedback_inbox(request_id,receipt,message,created_at) VALUES(?1,?2,?3,?4)')
    .bind(payload().requestId, 'FB-1234567890ABCDEF', '过期虚构内容', new Date(0).toISOString()).run()
  await off.tick()
  assert.deepEqual(await off.rows(), [])
  assert.deepEqual(off.api.calls, [])
})

test('配置异常不等于明确停收，缺少状态标记不能通过核验', async t => {
  for (const [label, vars, options] of [
    ['未设开关', { FEEDBACK_ENABLED: undefined }],
    ['开关值错误', { FEEDBACK_ENABLED: 'false' }],
    ['缺少数据库', {}, { omitPagesDb: true }],
    ['数据库误配为文本', { DB: 'not-a-database' }, { omitPagesDb: true }],
    ['缺少分钟限额', { FEEDBACK_PER_MINUTE: undefined }],
    ['日限额无效', { FEEDBACK_PER_DAY: '0' }],
  ]) {
    await t.test(label, async t => {
      const lab = await startPair(t, vars, options)
      const probe = await lab.probe()
      assert.equal(probe.status, 503)
      for (const on of [false, true]) assert.throws(() => checkPages(probe, pair.revision, on), /mismatch/)
      assert.equal((await lab.send(payload())).status, 503)
      assert.deepEqual(await lab.rows(), [])
      assert.deepEqual(lab.api.calls, [])
    })
  }
  const headers = { 'cache-control': 'no-store', 'x-feedback-build': pair.revision }
  for (const on of [false, true]) {
    const incomplete = new Response(null, { status: on ? 405 : 503, headers })
    assert.throws(() => checkPages(incomplete, pair.revision, on), /mismatch/)
  }
})

test('双包独立运行，重试与限额不重复入库，通知只发编号并按期清理', async t => {
  assert.doesNotMatch(pair.pages, /api\.github\.com|FEEDBACK_APP_|FEEDBACK_REPOSITORY|FEEDBACK_NOTIFY/)
  assert.doesNotMatch(pair.scheduled, /FEEDBACK_ENABLED|FEEDBACK_HOST|BEGIN (?:RSA )?PRIVATE KEY/)
  const lab = await startPair(t)
  const input = payload()
  const receipts = await Promise.all([lab.send(input), lab.send(input)])
  assert.deepEqual(receipts.map(x => x.status), [200, 200])
  const first = await receipts[0].json()
  assert.equal(first.requestId, input.requestId)
  assert.match(first.receipt, /^FB-[0-9A-F]{16}$/)
  assert.deepEqual(await receipts[1].json(), first)
  assert.equal((await lab.send({ ...input, message: '更改后的虚构内容' })).status, 409)
  assert.equal((await lab.send(payload())).status, 429)
  assert.deepEqual(await (await lab.send(input)).json(), first)
  assert.deepEqual((await lab.rows()).map(r => [r.message, r.delivery]), [[input.message, 'pending']])
  assert.deepEqual(lab.api.calls, [])
  await lab.tick()
  await lab.tick()
  assert.deepEqual(lab.api.calls.map(c => c.route), paths)
  assert.deepEqual(lab.api.calls.at(-1).body, issue(first.receipt))
  assert.deepEqual((await lab.rows()).map(r => [r.receipt, r.delivery, r.issue_no]), [[first.receipt, 'sent', 52]])
  await lab.tick(29)
  assert.equal((await lab.rows()).length, 1)
  await lab.tick(31)
  assert.deepEqual(await lab.rows(), [])
  assert.deepEqual(lab.api.calls.map(c => c.route), paths)
})
