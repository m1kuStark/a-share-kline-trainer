import { afterEach, beforeEach, expect, it, vi } from 'vitest'

beforeEach(() => vi.resetModules())
afterEach(() => vi.unstubAllGlobals())

function pending() {
  let resolve!: (response: Response) => void
  const response = new Promise<Response>(done => { resolve = done })
  return { response, resolve }
}

function formula(name: string) {
  return {
    id: 1, name, description: '', placement: 'sub', source: 'MID:CLOSE;', enabled: true,
    builtin: false, futureFunctions: [], createdAt: '2026-01-01', updatedAt: '2026-01-01',
  }
}

function controlFetch() {
  const earlier = pending()
  const later = pending()
  const fetch = vi.fn().mockReturnValueOnce(earlier.response).mockReturnValueOnce(later.response)
  vi.stubGlobal('fetch', fetch)
  return { fetch, earlier, later }
}

it('retains a successful formula library read when a newer overlapping request fails', async () => {
  const { fetch, earlier, later } = controlFetch()
  const { fetchFormulas, getLoadedFormulaLibrary } = await import('../../web/src/api')
  expect(getLoadedFormulaLibrary()).toEqual([])
  expect(fetch).not.toHaveBeenCalled()

  const first = fetchFormulas()
  const failure = expect(fetchFormulas()).rejects.toMatchObject({ status: 503 })
  const received = [formula('FIRST')]
  earlier.resolve(Response.json({ formulas: received }))
  await expect(first).resolves.toEqual({ formulas: received })
  later.resolve(new Response(null, { status: 503 }))
  await failure
  expect(getLoadedFormulaLibrary()).toEqual(received)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/formulas', '/api/formulas'])
})

it('does not let an older late response replace a newer successful formula library read', async () => {
  const { earlier, later } = controlFetch()
  const { fetchFormulas, getLoadedFormulaLibrary } = await import('../../web/src/api')
  const first = fetchFormulas()
  const second = fetchFormulas()
  const received = [formula('SECOND')]
  later.resolve(Response.json({ formulas: received }))
  await expect(second).resolves.toEqual({ formulas: received })
  earlier.resolve(Response.json({ formulas: [formula('FIRST')] }))
  await first
  expect(getLoadedFormulaLibrary()).toEqual(received)
})

it('merges a confirmed formula update into an earlier library read without dropping other formulas', async () => {
  const { fetch, earlier, later } = controlFetch()
  const { fetchFormulas, getLoadedFormulaLibrary, updateFormula } = await import('../../web/src/api')
  const old = formula('FIRST')
  const saved = { ...old, source: 'MID:MA(CLOSE,5);' }
  const unaffected = { ...formula('OTHER'), id: 2 }
  const read = fetchFormulas()
  const write = updateFormula(old.id, { source: saved.source })
  later.resolve(Response.json(saved))
  await expect(write).resolves.toEqual(saved)
  expect(getLoadedFormulaLibrary()).toEqual([saved])
  earlier.resolve(Response.json({ formulas: [old, unaffected] }))
  await read
  expect(getLoadedFormulaLibrary()).toEqual([saved, unaffected])
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/formulas', '/api/formulas/1'])
})

it('does not restore a confirmed deleted formula from an earlier library response', async () => {
  const { earlier, later } = controlFetch()
  const { deleteFormula, fetchFormulas, getLoadedFormulaLibrary } = await import('../../web/src/api')
  const removed = formula('REMOVE')
  const unaffected = { ...formula('OTHER'), id: 2 }
  const read = fetchFormulas()
  const write = deleteFormula(removed.id)
  later.resolve(new Response(null, { status: 204 }))
  await write
  earlier.resolve(Response.json({ formulas: [removed, unaffected] }))
  await read
  expect(getLoadedFormulaLibrary()).toEqual([unaffected])
})

it('serializes update and delete of the same formula when the first receipt is held', async () => {
  const { fetch, earlier, later } = controlFetch()
  const { deleteFormula, getLoadedFormulaLibrary, updateFormula } = await import('../../web/src/api')
  const saved = { ...formula('HELD'), source: 'MID:MA(CLOSE,3);' }
  const first = updateFormula(saved.id, { source: saved.source })
  const second = deleteFormula(saved.id)
  const sentBeforeFirstReceipt = fetch.mock.calls.length
  // The old client sends DELETE immediately: deliver its successful receipt
  // first and show that PUT's later receipt resurrects the deleted row.
  if (sentBeforeFirstReceipt > 1) {
    later.resolve(new Response(null, { status: 204 }))
    await second
  }
  earlier.resolve(Response.json(saved))
  await first
  if (sentBeforeFirstReceipt === 1) later.resolve(new Response(null, { status: 204 }))
  await second

  expect(getLoadedFormulaLibrary()).toEqual([])
  expect(sentBeforeFirstReceipt).toBe(1)
  expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(['PUT', 'DELETE'])
})

it('continues queued writes after a rejection and does not block another formula', async () => {
  const failed = pending()
  const next = pending()
  const other = { ...formula('OTHER'), id: 2 }
  const fetch = vi.fn((url: string, init: RequestInit) => {
    if (url.endsWith('/2')) return Promise.resolve(Response.json(other))
    return init.method === 'PUT' ? failed.response : next.response
  })
  vi.stubGlobal('fetch', fetch)
  const { deleteFormula, getLoadedFormulaLibrary, updateFormula } = await import('../../web/src/api')
  const first = expect(updateFormula(1, { source: 'MID:CLOSE;' })).rejects.toMatchObject({ status: 503 })
  const second = deleteFormula(1)
  await updateFormula(2, { source: other.source })
  const sentWhileHeld = fetch.mock.calls.map(([path]) => path)
  failed.resolve(new Response(null, { status: 503 }))
  await first
  next.resolve(new Response(null, { status: 204 }))
  await second
  expect(sentWhileHeld).toEqual(['/api/formulas/1', '/api/formulas/2'])
  expect(getLoadedFormulaLibrary()).toEqual([other])
})

it('does not resurrect a formula when a reopen reads a newly created row before its held receipt', async () => {
  const creation = pending()
  const created = formula('JUST_CREATED')
  const fetch = vi.fn()
    .mockReturnValueOnce(creation.response)
    .mockResolvedValueOnce(Response.json({ formulas: [created] }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ formulas: [] }))
  vi.stubGlobal('fetch', fetch)
  const { createFormula, deleteFormula, fetchFormulas, getLoadedFormulaLibrary } = await import('../../web/src/api')

  const write = createFormula({ name: created.name, placement: 'sub', source: created.source })
  await fetchFormulas() // The database has applied POST, but its response has not arrived.
  expect(getLoadedFormulaLibrary()).toEqual([created])
  await deleteFormula(created.id)
  await fetchFormulas() // A newer read has also observed the delete.
  expect(getLoadedFormulaLibrary()).toEqual([])
  creation.resolve(Response.json(created, { status: 201 }))
  await expect(write).resolves.toMatchObject({ id: created.id })
  expect(getLoadedFormulaLibrary()).toEqual([])
})
