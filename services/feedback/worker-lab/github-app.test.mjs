import assert from 'node:assert/strict'
import { randomUUID, verify } from 'node:crypto'
import { test } from 'node:test'
import { start } from './lab.mjs'

import { publicKey, config, repo, permissions, base, paths, payload, issue, github } from './github-fixture.mjs'

async function send(lab, data = payload()) {
  const r = await fetch(lab.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
  assert.equal(r.status, 200)
  const result = await r.json()
  assert.equal(result.requestId, data.requestId)
  assert.match(result.receipt, /^FB-[0-9A-F]{16}$/)
  return result.receipt
}

function checkJwt(header) {
  assert.match(header, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
  const [head, claims, signature] = header.slice(7).split('.')
  const decode = s => JSON.parse(Buffer.from(s, 'base64url'))
  assert.deepEqual(decode(head), { alg: 'RS256', typ: 'JWT' })
  const { iss, iat, exp } = decode(claims)
  const now = Math.floor(Date.now() / 1000)
  assert.equal(String(iss), config.FEEDBACK_APP_ID)
  assert.ok(iat <= now && iat >= now - 90 && exp > now && exp <= now + 600)
  assert.equal(verify('RSA-SHA256', Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, 'base64url')), true)
}

test('签名经公钥验证，按仓库 ID 申请最小权限，只向对应私仓发一个编号', async t => {
  const api = github()
  const lab = await start(t, { config, outbound: api.outbound })
  assert.equal(await lab.tick(), 'ok')
  const id = await send(lab)
  const next = await send(lab)
  assert.deepEqual(api.calls, [])
  assert.equal(await lab.tick(), 'ok')
  assert.deepEqual(api.calls.map(c => c.route), paths)
  const [installation, token, read, create] = api.calls
  for (const call of api.calls) {
    assert.equal(call.headers.get('x-github-api-version'), '2026-03-10')
    assert.ok(call.headers.get('user-agent'))
  }
  for (const call of [installation, token]) checkJwt(call.headers.get('authorization'))
  assert.deepEqual(token.body, { repository_ids: [803], permissions: { issues: 'write' } })
  for (const call of [read, create]) assert.equal(call.headers.get('authorization'), 'Bearer test-installation')
  const rows = await lab.rows()
  assert.deepEqual(rows.map(x => x.delivery), ['sent', 'pending'])
  assert.equal(rows[0].issue_no, 52)
  assert.deepEqual(create.body, issue(rows[0].receipt))
  assert.deepEqual(new Set(rows.map(x => x.receipt)), new Set([id, next]))
})

test('安装或授权过宽、仓库不匹配与跳转时不取单，清理和原回执仍可用', async t => {
  const api = github()
  const lab = await start(t, { config, outbound: api.outbound })
  const data = payload(), id = await send(lab, data)
  await lab.one('INSERT INTO feedback_inbox(request_id,receipt,message,created_at) VALUES(?,?,?,?)',
    [randomUUID(), 'FB-0000000000000000', '虚构过期', '2001-01-01T00:00:00.000Z'])
  for (const [step, changes] of [
    [0, { repository_selection: 'all' }], [0, { app_id: 99 }], [0, { account: { login: 'other' } }],
    [0, { suspended_at: '2026-01-01' }], [0, { permissions: { ...permissions, contents: 'read' } }],
    [1, { permissions: { issues: 'read' } }], [1, { repositories: [repo, { id: 2 }] }], [1, { token: '' }],
    [1, { permissions: { ...permissions, administration: 'write' } }], [1, { repositories: [{ ...repo, id: 804 }] }],
    [2, { private: false }], [2, { archived: true }], [2, { disabled: true }], [2, { has_issues: false }],
    [2, { id: 804 }], [2, { full_name: 'fixture/other' }], [2, { visibility: 'public' }],
    [0, null], [1, null], [2, null],
  ]) {
    api.calls.length = 0
    api.change = (i, body) => i !== step ? null : changes === null
      ? Response.redirect('https://invalid.example/redirect', 307)
      : Response.json({ ...body, ...changes }, { status: i === 1 ? 201 : 200 })
    assert.equal(await lab.tick(), 'exception', JSON.stringify(changes))
    assert.deepEqual(api.calls.map(c => c.route), paths.slice(0, step + 1))
    assert.deepEqual((await lab.rows()).map(r => [r.receipt, r.delivery]), [[id, 'pending']])
    assert.equal(await send(lab, data), id)
  }
  api.change = null
  assert.equal(await lab.tick(), 'ok')
  assert.equal((await lab.rows())[0].delivery, 'sent')
})

test('通知关停、缺少配置或签名无效时一律不外呼', async t => {
  for (const missing of [{ FEEDBACK_NOTIFY: '0' }, { FEEDBACK_APP_PRIVATE_KEY: undefined },
    { FEEDBACK_APP_PRIVATE_KEY: 'not a key' }, { FEEDBACK_REPOSITORY_ID: '0' }, { FEEDBACK_APP_ID: 'invalid' }]) {
    const api = github()
    const lab = await start(t, { config: { ...config, ...missing }, outbound: api.outbound })
    await send(lab)
    assert.equal(await lab.tick(), missing.FEEDBACK_NOTIFY === '0' ? 'ok' : 'exception')
    assert.deepEqual(api.calls, [])
    assert.equal((await lab.rows())[0].delivery, 'pending')
    await lab.close()
  }
})

test('创建回复丢失、不匹配或 D1 回写失败均待核对，重复触发不会二次发单', async t => {
  const api = github()
  const lab = await start(t, { config: { ...config, FEEDBACK_PER_MINUTE: '20' }, outbound: api.outbound })
  for (const change of [
    () => new Response(null, { status: 502 }), () => Response.redirect('https://invalid.example/retry', 307),
    r => Response.json(r), r => Response.json({ ...r, title: '不相符' }, { status: 201 }),
    r => Response.json({ ...r, repository_url: `${base}-other` }, { status: 201 }),
    r => Response.json({ ...r, number: -1 }, { status: 201 }),
    r => Response.json({ ...r, pull_request: {} }, { status: 201 }), null,
  ]) {
    const id = await send(lab)
    if (!change) await lab.db.prepare("CREATE TRIGGER stop_sent BEFORE UPDATE OF issue_no ON feedback_inbox BEGIN SELECT RAISE(ABORT,'write failed'); END").run()
    api.calls.length = 0
    api.change = (i, response) => i === 3 && change ? change(response) : null
    assert.equal(await lab.tick(), 'exception')
    assert.equal(await lab.tick(), 'ok')
    assert.deepEqual(api.calls.map(c => c.route), paths)
    assert.deepEqual(api.calls[3].body, issue(id))
    assert.deepEqual(await lab.one('SELECT delivery,issue_no FROM feedback_inbox WHERE receipt=?', [id]), { delivery: 'review', issue_no: null })
  }
})

test('两次维护同时接管同一条记录只创建一次且空轮不外呼', async t => {
  const api = github()
  const lab = await start(t, { config, outbound: api.outbound })
  const id = await send(lab)
  assert.deepEqual(await Promise.all([lab.tick(), lab.tick()]), ['ok', 'ok'])
  const writes = api.calls.filter(c => c.route === paths[3])
  assert.deepEqual(writes.map(c => c.body), [issue(id)])
  assert.deepEqual((await lab.rows()).map(r => [r.delivery, r.issue_no]), [['sent', 52]])
  api.calls.length = 0
  assert.equal(await lab.tick(), 'ok')
  assert.deepEqual(api.calls, [])
})

test('坏编号不外发且不阻塞下一条正常反馈，缺少明确的仓库状态不接管', async t => {
  const api = github()
  const lab = await start(t, { config, outbound: api.outbound })
  const invalid = '虚构的损坏记录，不应发出'
  await lab.one('INSERT INTO feedback_inbox(request_id,receipt,message,created_at) VALUES(?,?,?,?)',
    [randomUUID(), invalid, '虚构', new Date(Date.now() - 10000).toISOString()])
  const id = await send(lab)
  assert.equal(await lab.tick(), 'exception')
  assert.deepEqual(api.calls.map(c => c.route), paths.slice(0, 3))
  assert.deepEqual((await lab.rows()).map(r => r.delivery), ['review', 'pending'])
  for (const field of [{ archived: undefined }, { private: 'false' }, { has_issues: 'false' }]) {
    api.change = (step, body) => step === 2 ? Response.json({ ...body, ...field }) : null
    assert.equal(await lab.tick(), 'exception')
    assert.deepEqual((await lab.rows()).map(r => r.delivery), ['review', 'pending'])
  }
  api.change = null
  assert.equal(await lab.tick(), 'ok')
  assert.deepEqual(api.calls.filter(c => c.route === paths[3]).map(c => c.body), [issue(id)])
  assert.deepEqual((await lab.rows()).map(r => r.delivery), ['review', 'sent'])
})

test('D1 清理和工单回写只用官方有序参数且绑定次序正确', async () => {
  const { runScheduled } = await import('./scheduled.mjs')
  const id = 'FB-1111111111111111'
  const calls = []
  const DB = { prepare(sql) { return { bind(...args) { return { first() {
    calls.push({ sql, args })
    return { receipt: id }
  } } } } } }
  const client = async () => ({ rest: {
    repos: { get: async () => ({ data: repo }) },
    issues: { create: async () => ({ data: { number: 37 } }) },
  } })
  const now = Date.UTC(2026, 11, 15)
  assert.equal(await runScheduled({ scheduledTime: now }, {
    DB, FEEDBACK_NOTIFY: '1', FEEDBACK_REPOSITORY: repo.full_name, FEEDBACK_RETENTION_DAYS: '30',
  }, client), 'sent')
  assert.equal(calls.length, 4)
  assert.match(calls[0].sql, /created_at <= \?1/)
  assert.deepEqual(calls[0].args, ['2026-11-15T00:00:00.000Z'])
  assert.match(calls[3].sql, /issue_no=\?1 WHERE receipt=\?2/)
  assert.deepEqual(calls[3].args, [37, id])
})

test('模拟对端先保存工单再中断连接，重取回执后连续调度也不重复建单', async t => {
  const api = github(), saved = []
  let disconnected = false
  // A thrown fetcher error becomes an HTTP 500 in Miniflare. Close the loopback socket instead.
  async function peer(req, res) {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const path = new URL(req.url, 'https://api.github.com').pathname
    const request = new Request('https://api.github.com' + path, {
      method: req.method, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
    })
    const response = await api.outbound(request)
    const raw = await response.text()
    res.writeHead(response.status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(raw) })
    if (path.endsWith('/issues')) {
      saved.push(JSON.parse(raw))
      res.write(raw.slice(0, 1), () => { res.destroy(); disconnected = res.destroyed })
    } else res.end(raw)
  }
  const lab = await start(t, { config, outboundNode: peer })
  const data = payload(), id = await send(lab, data)
  assert.equal(await lab.tick(), 'exception')
  assert.equal(disconnected, true)
  assert.deepEqual(saved, [{ ...issue(id), repository_url: base, number: 52 }])
  assert.equal(await send(lab, data), id)
  for (let i = 0; i < 2; i++) assert.equal(await lab.tick(), 'ok')
  assert.deepEqual(api.calls.map(c => c.route), paths)
  assert.equal(saved.length, 1)
  assert.deepEqual((await lab.rows()).map(r => [r.receipt, r.delivery, r.issue_no]), [[id, 'review', null]])
})
