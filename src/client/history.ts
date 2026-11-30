import type { OuroborosRunReport, OuroborosRunSummary } from '../contract.ts'
import { OUROBOROS_EXTENSION_ID } from '../extension-id.ts'
import type { ExtensionAvailability, OuroborosBridge } from './dsh.ts'

type Scope = 'task' | 'all'
interface HistoryState {
  scope: Scope
  access: 'loading' | 'enabled' | 'disabled' | 'unbound'
  availability?: ExtensionAvailability | undefined
  runs?: readonly OuroborosRunSummary[] | undefined
  selected?: string | undefined
  report?: OuroborosRunReport | undefined
  error?: string | undefined
  reportPending: boolean
}

/** Session-local picker and report state. Each scope owns its list and selection. */
export function createHistory(bridge: OuroborosBridge) {
  let state: HistoryState = { scope: 'task', access: 'loading', reportPending: false }
  const listeners = new Set<() => void>()
  let listVersion = 0
  let reportVersion = 0
  let pending: Promise<void> | undefined
  let dirty = false
  const publish = (patch: Partial<HistoryState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }
  const invalidate = () => { listVersion++; reportVersion++; pending = undefined; dirty = false }
  const clear = { runs: undefined, selected: undefined, report: undefined, reportPending: false, error: undefined }
  function fail(cause: unknown) {
    const text = cause instanceof Error ? cause.message : String(cause)
    if (text.includes('extension_binding_required') || text.includes('extension_disabled')) {
      invalidate()
      publish({ ...clear, access: text.includes('extension_binding_required') ? 'unbound' : 'disabled' })
    } else publish({ error: text, reportPending: false })
  }
  async function select(id: string | undefined) {
    const token = ++reportVersion
    publish({ selected: id, report: id === state.selected ? state.report : undefined, reportPending: id !== undefined, error: undefined })
    if (id === undefined) return
    try {
      const report = await bridge.getReport(id)
      if (token === reportVersion) publish({ report, reportPending: false })
    } catch (cause) { if (token === reportVersion) fail(cause) }
  }
  async function load(token: number) {
    try {
      const availability = await bridge.availability(true)
      if (token !== listVersion) return
      if (!availability.enabled) {
        reportVersion++
        publish({ ...clear, availability, access: 'disabled' })
        return
      }
      publish({ availability, access: 'enabled', error: undefined })
      const runs = await bridge.listRuns(20, state.scope === 'task')
      if (token !== listVersion) return
      const selected = runs.find(run => run.runId === state.selected)?.runId ?? runs[0]?.runId
      publish({ runs })
      const detail = select(selected)
      // Only prefetch immutable reports. A live run is fetched when selected.
      for (const run of runs.slice(0, 5)) {
        if (run.runId !== selected && (run.status === 'passed' || run.status === 'failed')) {
          void bridge.getReport(run.runId).catch(() => undefined)
        }
      }
      await detail
    } catch (cause) { if (token === listVersion) fail(cause) }
  }
  function refresh() {
    if (pending) return pending
    const token = ++listVersion
    pending = load(token).finally(() => {
      if (token !== listVersion) return
      pending = undefined
      if (dirty) { dirty = false; void refresh() }
    })
    return pending
  }
  return {
    snapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    invalidate, refresh, select,
    onCalled(session: string, caller: string, extension: string, method: string) {
      if (state.access !== 'enabled' || !isRunCreated(session, caller, extension, method)) return
      if (pending) dirty = true
      else void refresh()
    },
    setScope(scope: Scope) {
      if (scope === state.scope) return pending ?? Promise.resolve()
      invalidate(); publish({ ...clear, scope }); return refresh()
    },
  }
}

/** Reads announced by the tab itself must never produce another read. */
export function isRunCreated(session: string, caller: string, extension: string, method: string) {
  return caller === session && extension === OUROBOROS_EXTENSION_ID && method === 'ouroboros.create-run'
}
