import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { startTrainerServer, type StartedTrainerServer } from '../src/index.js'

it('桌面服务启动入口能注入本机收件端，回执重试只触发一份脱敏模拟通知', async () => {
  const { localInbox } = await import('../../services/feedback/local.mjs')
  const { notifyOne } = await import('../../services/feedback/notify.mjs')
  const dir = await mkdtemp(join(tmpdir(), 'trainer-feedback-entry-'))
  const box = localInbox(':memory:'), listener = createServer(box.serve)
  let server: StartedTrainerServer | undefined
  try {
    await new Promise<void>((ok, fail) => listener.once('error', fail).listen(0, '127.0.0.1', ok))
    const addr = listener.address()
    if (!addr || typeof addr === 'string') throw Error('测试收件箱未启动')
    for (const [k,v] of Object.entries({ TRAINER_DB: join(dir,'test.sqlite'), TRAINER_DATA_DIR:dir,
      TRAINER_STATIC_DIR:dir, TDX_ROOT:'', HOST:'127.0.0.1', PORT:'0', OPEN_BROWSER:'0' })) vi.stubEnv(k,v)
    server = await startTrainerServer({ feedback:{ mode:'local', endpoint:`http://127.0.0.1:${addr.port}/feedback` } })
    const url = new URL('/api/feedback', server.url)
    expect(await (await fetch(url)).json()).toEqual({ mode:'local' })
    const message = '合成反馈不进工单', requestId = randomUUID()
    const send = async () => (await fetch(url, {method:'POST', headers:{'content-type':'application/json'},body:JSON.stringify({message,requestId})})).json()
    const result = await send()
    expect(result).toEqual({requestId,receipt:expect.stringMatching(/^FB-[0-9A-F]{16}$/)})
    expect(await send()).toEqual(result)
    const create = vi.fn().mockResolvedValue({data:{number:23}})
    const account = { owner:'example', repo:'feedback' }
    const api = {rest:{repos:{get:async()=>({data:{private:true,archived:false,has_issues:true,full_name:'example/feedback'}})},issues:{create}}}
    expect(await notifyOne(box.one,api,account)).toBe('sent')
    expect(await notifyOne(box.one,api,account)).toBe('empty')
    expect(create).toHaveBeenCalledExactlyOnceWith({...account,title:`训练器反馈 ${result.receipt}`,body:'请在反馈收件箱按编号查看。'})
    expect(box.db.prepare('SELECT message, receipt, issue_no FROM feedback_inbox').all()).toEqual([{message,receipt:result.receipt,issue_no:23}])
  } finally {
    await server?.shutdown()
    await new Promise<void>(ok => listener.close(()=>ok()))
    box.close()
    vi.unstubAllEnvs()
    await rm(dir,{recursive:true,force:true})
  }
})
