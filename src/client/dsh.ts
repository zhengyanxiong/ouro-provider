/**
 * Structural declarations for the DSH client surfaces this view consumes.
 *
 * The provider is an independent bundle, so it names only the members it uses
 * instead of importing the whole browser package set of the host.
 */
import type { ComponentType } from 'react'
import type { OuroborosRunReport, OuroborosRunStep, OuroborosRunSummary } from '../contract.ts'
import type { OuroborosLocaleKey } from './locales.ts'

/** One failure reported by a Remote method. */
export interface RemoteFailure {
  readonly code: string
  readonly message: string
}

/** The result envelope every Remote method returns. */
export type RemoteResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: RemoteFailure }

/** One extension call as the Remote carrier accepts it. */
export interface ExtensionCallRequest {
  readonly sessionId: string
  readonly taskId: string
  readonly extensionId: string
  readonly method: string
  readonly input: string
}

/** One attempt inside a Loom task, as far as Session resolution needs it. */
export interface SnapshotAttempt {
  readonly sessionIds?: readonly string[]
}

/** Availability overrides one task carries, keyed by extension id. */
export type SnapshotExtensionMap = Readonly<Record<string, { readonly enabled?: boolean }>>

/** One Loom task, as far as Session resolution needs it. */
export interface SnapshotTask {
  readonly id?: string
  readonly attempts?: readonly SnapshotAttempt[]
  readonly extensions?: SnapshotExtensionMap
}

/** The catalog snapshot fields the view reads. */
export interface CatalogSnapshotLike {
  readonly tasks?: readonly SnapshotTask[]
  readonly extensions?: SnapshotExtensionMap
}

/** Where an extension's availability came from, in resolution order. */
export interface ExtensionAvailability {
  readonly enabled: boolean
  readonly source: 'task' | 'global' | 'default'
}

/** The Remote methods this view calls through the mounted Loom namespace. */
export interface LoomRemoteFace {
  snapshot(): Promise<RemoteResult<CatalogSnapshotLike>>
  callExtension(request: ExtensionCallRequest): Promise<RemoteResult<{ readonly value: string }>>
}

/** Slot registration options this view supplies. */
export interface SlotRegistrationOptions {
  readonly name: string
  readonly id: string
  readonly order?: number
  readonly label?: string | (() => string)
}

/** The Slot registry surface this view registers against. */
export interface SlotsFace {
  inject(name: string, register: () => () => void): void
  register<Props>(options: SlotRegistrationOptions, component: ComponentType<Props>): () => void
}

/** The Locale registry surface this view registers against. */
export interface LocaleFace {
  register(namespace: string, dictionaries: { readonly en: OuroborosLocaleKey; readonly zh: OuroborosLocaleKey }): () => void
  bind(namespace: string): (key: string) => string
}

/** The client context the Web loader hands to this plugin. */
declare module '@deepseek-ai/cordis' {
  interface Context {
    readonly slots: SlotsFace
    readonly locale: LocaleFace
    readonly remote: {
      readonly loom: LoomRemoteFace
      /** Loom announces every extension call that passed its policy. */
      $on(event: 'loom/extension-called', handler: (sessionId: string, extensionId: string, method: string) => void): () => void
    }
  }
}

/**
 * Report whether a decoded wire value is a non-null object.
 *
 * @param value - the decoded JSON value.
 * @returns true when the value can be read by key.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Read one run summary out of the wire payload.
 *
 * @param value - one decoded list entry.
 * @returns the summary, or undefined when the entry is unusable.
 */
function readSummary(value: unknown): OuroborosRunSummary | undefined {
  if (!isRecord(value) || typeof value.runId !== 'string' || typeof value.status !== 'string') return undefined
  if (typeof value.total !== 'number' || typeof value.assertionPassed !== 'number') return undefined
  const caseNames = Array.isArray(value.caseNames) ? value.caseNames.filter((name): name is string => typeof name === 'string') : []
  return {
    runId: value.runId as OuroborosRunSummary['runId'],
    status: value.status as OuroborosRunSummary['status'],
    remoteStatus: typeof value.remoteStatus === 'string' ? value.remoteStatus : undefined,
    envName: typeof value.envName === 'string' ? value.envName : '',
    externalRef: typeof value.externalRef === 'string' ? value.externalRef : undefined,
    triggeredBy: typeof value.triggeredBy === 'string' ? value.triggeredBy : undefined,
    startedAt: typeof value.startedAt === 'string' ? value.startedAt : '',
    finishedAt: typeof value.finishedAt === 'string' ? value.finishedAt : undefined,
    durationMs: typeof value.durationMs === 'number' ? value.durationMs : undefined,
    caseNames,
    total: value.total,
    passed: typeof value.passed === 'number' ? value.passed : 0,
    failed: typeof value.failed === 'number' ? value.failed : 0,
    cleanupFailed: typeof value.cleanupFailed === 'number' ? value.cleanupFailed : 0,
    assertionTotal: typeof value.assertionTotal === 'number' ? value.assertionTotal : 0,
    assertionPassed: value.assertionPassed,
  }
}

/**
 * Decode the run list an extension call returned.
 *
 * @param value - the JSON string carried by the call result.
 * @returns the decoded summaries.
 * @throws Error when the payload is not a JSON array of summaries.
 */
export function decodeRuns(value: string): readonly OuroborosRunSummary[] {
  const parsed: unknown = JSON.parse(value)
  if (!Array.isArray(parsed)) throw new Error('extension returned a non-array run list')
  return parsed.flatMap(entry => readSummary(entry) ?? [])
}

/**
 * Decode one executed step of a report.
 *
 * @param value - the decoded `steps` entry.
 * @param fallbackIndex - position used when the entry carries no index.
 * @returns the step, or undefined when the entry is not an object.
 */
function decodeStep(value: unknown, fallbackIndex: number): OuroborosRunStep | undefined {
  if (!isRecord(value)) return undefined
  const assertions = Array.isArray(value.assertions)
    ? value.assertions.flatMap(entry => {
      if (!isRecord(entry) || typeof entry.expression !== 'string') return []
      return [{
        expression: entry.expression,
        status: entry.status === 'passed' ? 'passed' as const : 'failed' as const,
        message: typeof entry.message === 'string' ? entry.message : undefined,
        actual: typeof entry.actual === 'string' ? entry.actual : undefined,
      }]
    })
    : []
  return {
    index: typeof value.index === 'number' ? value.index : fallbackIndex,
    name: typeof value.name === 'string' ? value.name : `Step ${fallbackIndex + 1}`,
    method: typeof value.method === 'string' ? value.method : '',
    path: typeof value.path === 'string' ? value.path : '',
    status: typeof value.status === 'string' ? value.status as OuroborosRunStep['status'] : 'queued',
    statusCode: typeof value.statusCode === 'number' ? value.statusCode : undefined,
    durationMs: typeof value.durationMs === 'number' ? value.durationMs : undefined,
    error: typeof value.error === 'string' ? value.error : undefined,
    requestId: typeof value.requestId === 'string' ? value.requestId : undefined,
    requestUrl: typeof value.requestUrl === 'string' ? value.requestUrl : undefined,
    responsePreview: typeof value.responsePreview === 'string' ? value.responsePreview : undefined,
    iterations: typeof value.iterations === 'number' ? value.iterations : 0,
    assertions,
  }
}

/**
 * Decode an optional step list.
 *
 * @param value - the decoded `steps` field.
 * @returns the steps in report order.
 */
function decodeSteps(value: unknown): readonly OuroborosRunStep[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry, index) => decodeStep(entry, index) ?? [])
}

/**
 * Decode the run report an extension call returned.
 *
 * @param value - the JSON string carried by the call result.
 * @returns the decoded report.
 * @throws Error when the payload carries no usable summary.
 */
export function decodeReport(value: string): OuroborosRunReport {
  const parsed: unknown = JSON.parse(value)
  if (!isRecord(parsed)) throw new Error('extension returned a non-object report')
  const summary = readSummary(parsed.summary)
  if (summary === undefined) throw new Error('extension report has no usable summary')
  const environment = isRecord(parsed.environment) ? parsed.environment : {}
  const cases = Array.isArray(parsed.cases)
    ? parsed.cases.flatMap(entry => {
      if (!isRecord(entry) || typeof entry.caseId !== 'string' || typeof entry.status !== 'string') return []
      return [{
        caseId: entry.caseId,
        caseName: typeof entry.caseName === 'string' ? entry.caseName : entry.caseId,
        status: entry.status as OuroborosRunReport['cases'][number]['status'],
        remoteStatus: typeof entry.remoteStatus === 'string' ? entry.remoteStatus : undefined,
        durationMs: typeof entry.durationMs === 'number' ? entry.durationMs : undefined,
        error: typeof entry.error === 'string' ? entry.error : undefined,
        cleanupStatus: typeof entry.cleanupStatus === 'string' ? entry.cleanupStatus : undefined,
        assertionTotal: typeof entry.assertionTotal === 'number' ? entry.assertionTotal : 0,
        assertionPassed: typeof entry.assertionPassed === 'number' ? entry.assertionPassed : 0,
        steps: decodeSteps(entry.steps),
        cleanup: decodeSteps(entry.cleanup),
      }]
    })
    : []
  return {
    summary,
    cases,
    environment: {
      id: typeof environment.id === 'string' ? environment.id : '',
      name: typeof environment.name === 'string' ? environment.name : '',
      baseUrl: typeof environment.baseUrl === 'string' ? environment.baseUrl : undefined,
    },
  }
}

/**
 * Resolve the Loom task one Session is working on.
 *
 * @param remote - the mounted Loom Remote namespace.
 * @param sessionId - the Session the view is rendered for.
 * @returns the Task id owning that Session.
 * @throws Error when the snapshot fails or no Task claims the Session.
 */
export async function resolveTaskId(remote: LoomRemoteFace, sessionId: string): Promise<string> {
  return (await resolveBinding(remote, sessionId, 'ouroboros')).taskId
}

/**
 * Resolve both the Task and that Task's extension availability in one snapshot.
 *
 * The order mirrors Loom's own policy: a task entry wins over the catalog entry,
 * and both win over the registered default.
 *
 * @param remote - the mounted Loom Remote namespace.
 * @param sessionId - the Session the view is rendered for.
 * @param extensionId - the extension whose availability is resolved.
 * @returns the Task id and where its availability came from.
 * @throws Error when the snapshot fails or no Task claims the Session.
 */
export async function resolveBinding(
  remote: LoomRemoteFace,
  sessionId: string,
  extensionId: string,
): Promise<{ readonly taskId: string; readonly availability: ExtensionAvailability }> {
  const snapshot = await remote.snapshot()
  if (!snapshot.ok) throw new Error(`${snapshot.error.code}: ${snapshot.error.message}`)
  const task = (snapshot.value.tasks ?? []).find(entry =>
    (entry.attempts ?? []).some(attempt => attempt.sessionIds?.includes(sessionId) === true))
  if (task?.id === undefined || task.id.length === 0) throw new Error('extension_binding_required: this session is not bound to a Loom task')
  const override = task.extensions?.[extensionId]?.enabled
  if (override !== undefined) return { taskId: task.id, availability: { enabled: override, source: 'task' } }
  const catalog = snapshot.value.extensions?.[extensionId]?.enabled
  if (catalog !== undefined) return { taskId: task.id, availability: { enabled: catalog, source: 'global' } }
  return { taskId: task.id, availability: { enabled: true, source: 'default' } }
}

/** The data operations the view renders, bound to one Session. */
export interface OuroborosBridge {
  /** Loom's availability decision for this Task, read before any extension call. */
  availability(fresh?: boolean): Promise<ExtensionAvailability>
  listRuns(limit: number, onlyTask: boolean): Promise<readonly OuroborosRunSummary[]>
  getReport(runId: string): Promise<OuroborosRunReport>
}

/**
 * Bind the Ouroboros methods to one Session's Task.
 *
 * The Task resolution is memoized: the view calls this bridge on every render
 * pass, and re-reading the whole catalog snapshot for each call would turn one
 * panel interaction into a request storm.
 *
 * @param remote - the mounted Loom Remote namespace.
 * @param sessionId - the Session the view is rendered for.
 * @returns the bridge the view calls.
 */
export function createBridge(remote: LoomRemoteFace, sessionId: string): OuroborosBridge {
  let bound: Promise<{ readonly taskId: string; readonly availability: ExtensionAvailability }> | undefined
  /** Reports of runs that already finished, which cannot change any more. */
  const reports = new Map<string, OuroborosRunReport>()
  /** Report reads in flight, shared by a prefetch and a selection of the same run. */
  const pending = new Map<string, Promise<OuroborosRunReport>>()

  /** Resolve the Task once, and allow a retry after a failed resolution. */
  const binding = (): Promise<{ readonly taskId: string; readonly availability: ExtensionAvailability }> => {
    if (bound === undefined) {
      const pending = resolveBinding(remote, sessionId, 'ouroboros')
      bound = pending
      pending.catch(() => { if (bound === pending) bound = undefined })
    }
    return bound
  }

  const call = async (method: string, input: unknown, current?: Awaited<ReturnType<typeof binding>>): Promise<string> => {
    const boundTask = current ?? await binding()
    if (!boundTask.availability.enabled) throw new Error('extension_disabled: Ouroboros is disabled')
    const task = boundTask.taskId
    const result = await remote.callExtension({
      sessionId,
      taskId: task,
      extensionId: 'ouroboros',
      method,
      input: JSON.stringify(input),
    })
    if (!result.ok) {
      // A rebound Session makes the cached Task wrong; the next call resolves it again.
      if (/extension_(binding_required|disabled)/.test(`${result.error.code}: ${result.error.message}`)) bound = undefined
      throw new Error(`${result.error.code}: ${result.error.message}`)
    }
    return result.value.value
  }

  return {
    async availability(fresh = false) {
      if (fresh) bound = undefined
      return (await binding()).availability
    },
    async listRuns(limit, onlyTask) {
      return decodeRuns(await call('ouroboros.list-runs', { limit, onlyTask }))
    },
    async getReport(runId) {
      // A finished run never changes; re-reading one on every selection costs a
      // round trip the tab cannot hide. A live run is always re-read, and a read
      // already in flight is shared so prefetch and selection cannot duplicate it.
      const current = await binding()
      if (!current.availability.enabled) throw new Error('extension_disabled: Ouroboros is disabled')
      const key = JSON.stringify([current.taskId, runId])
      const cached = reports.get(key)
      if (cached !== undefined) return cached
      const inflight = pending.get(key)
      if (inflight !== undefined) return inflight
      const request = call('ouroboros.get-report', { runId }, current)
        .then(value => {
          const report = decodeReport(value)
          if (report.summary.status !== 'queued' && report.summary.status !== 'running') reports.set(key, report)
          return report
        })
        .finally(() => { pending.delete(key) })
      pending.set(key, request)
      return request
    },
  }
}
