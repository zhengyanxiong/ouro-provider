import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  OuroborosRunAssertion,
  OuroborosRunCase,
  OuroborosRunId,
  OuroborosRunReport,
  OuroborosRunStatus,
  OuroborosRunStep,
  OuroborosRunSummary,
} from './contract.ts'
import { OuroborosProviderError } from './contract.ts'
import { isRecord } from './parse.ts'

const RUN_STATUSES = new Set(['queued', 'running', 'passed', 'failed', 'cancelled', 'timed_out', 'exhausted', 'error'])

/**
 * Map one Ouroboros run status onto the Workloom vocabulary.
 *
 * A definitive assertion failure stays `failed`; a terminal state that is not an
 * answer (`cancelled`, `timed_out`, `exhausted`, `error`) becomes `unknown`, so
 * neither the view nor a caller can read it as a pass.
 *
 * @param value - the status a report carries.
 * @returns the Workloom status.
 * @throws OuroborosProviderError with `remote_failed` for an unknown status.
 */
function mapRunStatus(value: unknown): OuroborosRunStatus {
  if (typeof value !== 'string' || !RUN_STATUSES.has(value)) {
    throw new OuroborosProviderError('remote_failed', 'Ouroboros run status is invalid')
  }
  if (value === 'passed' || value === 'queued' || value === 'running' || value === 'failed') return value
  return 'unknown'
}

/**
 * Map a step or assertion status, which uses a wider vocabulary than a run.
 *
 * @param value - the status a step or assertion carries.
 * @returns `passed` only for an explicit pass, `not_run` for a skipped step,
 *   and every other value as a failure.
 */
function mapStepStatus(value: unknown): OuroborosRunStatus {
  if (value === 'passed') return 'passed'
  if (value === 'queued' || value === 'running') return value
  if (value === 'skipped' || value === 'not_run') return 'not_run'
  return 'failed'
}

/**
 * Read an optional string field from external data.
 *
 * @param value - the raw field.
 * @returns the string, or undefined when the field is absent or another type.
 */
function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Only a missing or null reference is unclaimed; every string is opaque. */
export function runAttribution(run: Record<string, unknown>): Pick<OuroborosRunSummary, 'externalRef' | 'triggeredBy'> {
  const ref = run.external_ref
  if (ref != null && typeof ref !== 'string') throw new OuroborosProviderError('remote_failed', 'Invalid Ouroboros external reference')
  return { externalRef: ref ?? undefined, triggeredBy: readText(run.triggered_by) }
}

/**
 * Read an optional count from external data.
 *
 * @param value - the raw field.
 * @returns the finite number, or undefined when the field is absent.
 */
function readCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * Read the case names a run summary carries.
 *
 * @param value - the raw `case_names` field.
 * @returns the case names in report order; empty when the field is absent.
 */
function readCaseNames(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(entry => {
    const name = isRecord(entry) ? readText(entry.case_name) : undefined
    return name === undefined ? [] : [name]
  })
}

/**
 * Build one summary from a report run object.
 *
 * @param run - the `run` object of a report or one `items` entry.
 * @returns the summary the execution history renders.
 * @throws OuroborosProviderError with `remote_failed` when the identity is unusable.
 */
function summaryOf(run: Record<string, unknown>): OuroborosRunSummary {
  const id = readText(run.id)
  if (id === undefined) throw new OuroborosProviderError('remote_failed', 'Ouroboros run id is invalid')
  return {
    runId: brandString<OuroborosRunId>(id),
    status: mapRunStatus(run.status),
    remoteStatus: readText(run.status),
    envName: readText(run.env_name) ?? '',
    ...runAttribution(run),
    startedAt: readText(run.started_at) ?? '',
    finishedAt: readText(run.finished_at),
    durationMs: readCount(run.duration_ms),
    caseNames: readCaseNames(run.case_names),
    total: readCount(run.total) ?? 0,
    passed: readCount(run.passed) ?? 0,
    failed: readCount(run.failed) ?? 0,
    cleanupFailed: readCount(run.cleanup_failed) ?? 0,
    assertionTotal: readCount(run.assertion_total) ?? 0,
    assertionPassed: readCount(run.assertion_passed) ?? 0,
  }
}

/**
 * Read one assertion of an executed step.
 *
 * @param value - one `assertions` entry.
 * @returns the assertion, or undefined when it carries no expression.
 */
function readAssertion(value: unknown): OuroborosRunAssertion | undefined {
  if (!isRecord(value)) return undefined
  const expression = readText(value.expression)
  if (expression === undefined) return undefined
  return {
    expression,
    status: value.status === 'passed' ? 'passed' : 'failed',
    message: readText(value.message),
    actual: readText(value.actual),
  }
}

/**
 * Read one executed step.
 *
 * @param value - one `steps` or `cleanup_steps` entry.
 * @param fallbackIndex - position used when the entry carries no index.
 * @returns the step, or undefined when the entry is not an object.
 */
function readStep(value: unknown, fallbackIndex: number): OuroborosRunStep | undefined {
  if (!isRecord(value)) return undefined
  const assertions = Array.isArray(value.assertions) ? value.assertions.flatMap(entry => readAssertion(entry) ?? []) : []
  const request = isRecord(value.request) ? value.request : undefined
  const iterations = Array.isArray(value.iterations) ? value.iterations.length : 0
  return {
    index: readCount(value.index) ?? fallbackIndex,
    name: readText(value.name) ?? `Step ${fallbackIndex + 1}`,
    method: readText(value.method) ?? '',
    path: readText(value.path) ?? '',
    status: mapStepStatus(value.status),
    statusCode: readCount(value.status_code),
    durationMs: readCount(value.duration_ms),
    error: readText(value.error),
    requestId: readText(value.request_id),
    requestUrl: readText(request?.url),
    responsePreview: readText(value.response_preview),
    iterations,
    assertions,
  }
}

/**
 * Read a list of executed steps.
 *
 * @param value - the raw `steps` field.
 * @returns the steps in execution order.
 */
function readSteps(value: unknown): readonly OuroborosRunStep[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry, index) => readStep(entry, index) ?? [])
}

/**
 * Read one planned step as a not-yet-executed step.
 *
 * @param value - one `plan.steps` entry.
 * @param fallbackIndex - position used when the entry carries no index.
 * @returns the planned step, or undefined when the entry is not an object.
 */
function readPlannedStep(value: unknown, fallbackIndex: number): OuroborosRunStep | undefined {
  if (!isRecord(value)) return undefined
  return {
    index: readCount(value.index) ?? fallbackIndex,
    name: readText(value.name) ?? `Step ${fallbackIndex + 1}`,
    method: readText(value.method) ?? '',
    path: readText(value.path) ?? '',
    status: 'queued',
    iterations: 0,
    assertions: [],
  }
}

/**
 * Read one executed case out of a report.
 *
 * A case with no executed steps yet still renders its plan, so an in-flight run
 * shows the steps it is about to take instead of an empty panel.
 *
 * @param value - one `cases` entry.
 * @param plan - the planned steps for that case id.
 * @returns the case, or undefined when the entry carries no identity.
 */
function readCase(value: unknown, plan: readonly unknown[]): OuroborosRunCase | undefined {
  if (!isRecord(value)) return undefined
  const caseId = readText(value.case_id)
  if (caseId === undefined) return undefined
  const result = isRecord(value.result) ? value.result : undefined
  const executed = readSteps(result?.steps)
  return {
    caseId,
    caseName: readText(value.case_name) ?? caseId,
    status: mapStepStatus(value.status),
    remoteStatus: readText(value.status),
    durationMs: readCount(value.duration_ms),
    error: readText(value.error_summary) ?? readText(result?.error),
    cleanupStatus: readText(value.cleanup_status),
    assertionTotal: readCount(value.assertion_total) ?? readCount(result?.assertion_total) ?? 0,
    assertionPassed: readCount(value.assertion_passed) ?? readCount(result?.assertion_passed) ?? 0,
    steps: executed.length > 0 ? executed : plan.flatMap((entry, index) => readPlannedStep(entry, index) ?? []),
    cleanup: readSteps(result?.cleanup_steps),
  }
}

/**
 * Index the plan steps by case id.
 *
 * @param value - the raw `plan` field.
 * @returns planned steps keyed by case id; absent ids map to an empty list.
 */
function readPlan(value: unknown): ReadonlyMap<string, readonly unknown[]> {
  const plan = new Map<string, readonly unknown[]>()
  if (!Array.isArray(value)) return plan
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const caseId = readText(entry.case_id)
    if (caseId === undefined) continue
    plan.set(caseId, Array.isArray(entry.steps) ? entry.steps : [])
  }
  return plan
}

/**
 * Map the `GET /runs` payload onto the execution history.
 *
 * @param body - the decoded response body.
 * @returns the summaries in the order Ouroboros returned them.
 * @throws OuroborosProviderError with `remote_failed` when the payload is unusable.
 */
export function parseRunSummaries(body: unknown): readonly OuroborosRunSummary[] {
  const data = isRecord(body) ? body.data : undefined
  const items = isRecord(data) ? data.items : undefined
  if (!Array.isArray(items)) throw new OuroborosProviderError('remote_failed', 'Ouroboros run list is invalid')
  return items.map(entry => {
    if (!isRecord(entry)) throw new OuroborosProviderError('remote_failed', 'Ouroboros run entry is invalid')
    return summaryOf(entry)
  })
}

/**
 * Map the `GET /runs/{id}` payload onto the report the test view renders.
 *
 * @param body - the decoded response body.
 * @returns the run summary, its executed cases and the environment it ran in.
 * @throws OuroborosProviderError with `remote_failed` when the run is unusable.
 */
export function parseRunReport(body: unknown): OuroborosRunReport {
  const data = isRecord(body) && isRecord(body.data) ? body.data : undefined
  const run = data?.run
  if (!isRecord(run)) throw new OuroborosProviderError('remote_failed', 'Ouroboros report is invalid')
  const plan = readPlan(data?.plan)
  const cases = Array.isArray(data?.cases)
    ? data.cases.flatMap(entry => readCase(entry, isRecord(entry) ? plan.get(String(entry.case_id)) ?? [] : []) ?? [])
    : []
  const environment = isRecord(data?.environment) ? data.environment : undefined
  return {
    summary: summaryOf(run),
    cases,
    environment: {
      id: readText(environment?.id) ?? '',
      name: readText(environment?.name) ?? '',
      baseUrl: readText(environment?.base_url),
    },
  }
}
