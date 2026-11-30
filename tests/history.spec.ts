import { expect, it, vi } from 'vitest'
import { createBridge, type ExtensionCallRequest, type LoomRemoteFace } from '../src/client/dsh.ts'
import { createHistory } from '../src/client/history.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const row = (runId: string, status = 'running') => ({ runId, status, caseNames: [runId], total: 1, assertionPassed: 0, envName: 'dev', startedAt: '' })
const report = (runId: string, status = 'running') => ({ summary: row(runId, status), cases: [], environment: {} })
function fixture(handle: (request: ExtensionCallRequest) => Promise<unknown>, enabled = true, bound = true) {
  const remote: LoomRemoteFace = {
    snapshot: async () => ({ ok: true, value: { tasks: bound ? [{ id: 'task', attempts: [{ sessionIds: ['s'] }], extensions: { ouroboros: { enabled } } }] : [] } }),
    callExtension: vi.fn(async request => ({ ok: true as const, value: { value: JSON.stringify(await handle(request)) } })),
  }
  return { remote, history: createHistory(createBridge(remote, 's')) }
}

it('discards a slow all-runs result after switching back to task, including its selection', async () => {
  const late = deferred<unknown>(), entered = deferred<void>()
  const { history } = fixture(async req => {
    if (req.method === 'ouroboros.get-report') return report(JSON.parse(req.input).runId)
    if (JSON.parse(req.input).onlyTask) return [row('mine')]
    entered.resolve(); return late.promise
  })
  const stale = history.setScope('all'); await entered.promise
  await history.setScope('task'); late.resolve([row('unclaimed')]); await stale
  expect(history.snapshot().selected).toBe('mine')
  expect(history.snapshot().report?.summary.runId).toBe('mine')
})

it('clears a removed selection and report immediately on scope change', async () => {
  const { history } = fixture(async req => req.method === 'ouroboros.get-report' ? report('foreign') : JSON.parse(req.input).onlyTask ? [] : [row('foreign')])
  await history.setScope('all'); expect(history.snapshot().selected).toBe('foreign')
  const load = history.setScope('task'); expect(history.snapshot().report).toBeUndefined()
  await load; expect(history.snapshot().selected).toBeUndefined(); expect(history.snapshot().runs).toEqual([])
})

it('refreshes the selected live report without requiring a new selection', async () => {
  let status = 'running'
  const { history } = fixture(async req => req.method === 'ouroboros.get-report' ? report('a', status) : [row('a', status)])
  await history.refresh(); expect(history.snapshot().report?.summary.status).toBe('running')
  status = 'passed'; await history.refresh(); expect(history.snapshot().report?.summary.status).toBe('passed')
})

it.each([[false, true, 'disabled'], [true, false, 'unbound']] as const)('makes no extension calls while access is denied', async (enabled, bound, expected) => {
  const { history, remote } = fixture(async () => [], enabled, bound)
  await history.refresh(); expect(history.snapshot().access).toBe(expected); expect(remote.callExtension).not.toHaveBeenCalled()
})

it('ignores read feedback and coalesces create notifications received during one read', async () => {
  const entered = deferred<void>(), late = deferred<unknown>(), trailing = deferred<void>()
  let lists = 0
  const { history } = fixture(async req => {
    if (req.method !== 'ouroboros.list-runs') throw new Error('unexpected report')
    lists++
    if (lists === 1) { entered.resolve(); return late.promise }
    trailing.resolve(); return []
  })
  const load = history.refresh(); await entered.promise
  for (const method of ['ouroboros.list-runs', 'ouroboros.get-report', 'other.create-run']) history.onCalled('s', 's', 'ouroboros', method)
  history.onCalled('s', 'other-session', 'ouroboros', 'ouroboros.create-run')
  expect(lists).toBe(1)
  for (let n = 0; n < 4; n++) history.onCalled('s', 's', 'ouroboros', 'ouroboros.create-run')
  late.resolve([]); await load; await trailing.promise; await history.refresh()
  history.onCalled('s', 's', 'ouroboros', 'ouroboros.list-runs')
  await Promise.resolve(); expect(lists).toBe(2)
})

it('does not restore a slow report after selecting a different run', async () => {
  const entered = deferred<void>(), late = deferred<unknown>()
  const { history } = fixture(async req => {
    if (req.method === 'ouroboros.list-runs') return [row('old'), row('new')]
    if (JSON.parse(req.input).runId === 'old') { entered.resolve(); return late.promise }
    return report('new')
  })
  const load = history.refresh(); await entered.promise
  await history.select('new'); late.resolve(report('old')); await load
  expect(history.snapshot().report?.summary.runId).toBe('new')
})
