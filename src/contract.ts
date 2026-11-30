import type { Branded } from '@deepseek-ai/dsh-brand'
import { LoomExtensionError } from 'dsh-workloom/extensions'

/**
 * Opaque Ouroboros run identity.
 *
 * Branded so a run id cannot be confused with a case name or a task id at a call site.
 */
export type OuroborosRunId = Branded<'ouroboros.run.id'>

/**
 * Provider configuration owned by the profile, never by a task request.
 *
 * A task may only decide whether the extension is enabled; connection and
 * credentials stay out of reach of the caller.
 */
export interface OuroborosConfig {
  readonly baseUrl: string
  readonly envId: string
  readonly username: string
  readonly passwordEnv: string
  readonly deadlineMs: number
}

/**
 * Input accepted by the Workloom create-run API.
 *
 * `variables` is declared but always refused: the verified Ouroboros `/runs`
 * request has no variables field, so the provider rejects rather than ignores it.
 */
export interface CreateOuroborosRunInput {
  readonly caseName: string
  readonly variables?: Readonly<Record<string, string>> | undefined
  /**
   * Opaque owning reference stored on the run.
   *
   * Loom passes `loom:<taskId>`, so a run started here is attributed to the
   * Task without a process-local ledger.
   */
  readonly externalRef?: string | undefined
}

/** The owning reference this Session's Task maps to. */
export interface OuroborosTaskRef {
  readonly ref: string
}

/**
 * Workloom-compatible run status.
 *
 * `unknown` covers a terminal Ouroboros state that is not a definitive answer
 * (`cancelled`, `timed_out`, `exhausted`, `error`), and `not_run` a step or case
 * that never executed. Neither may be read as a pass.
 */
export type OuroborosRunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'unknown' | 'not_run'

/**
 * Workloom-compatible run result.
 *
 * Read-only so a caller cannot mutate a report another part of the task holds.
 */
export interface OuroborosRun {
  readonly runId: OuroborosRunId
  readonly caseName: string
  readonly status: OuroborosRunStatus
  readonly variables: Readonly<Record<string, string>>
  readonly error?: string | undefined
}

/**
 * One Ouroboros run as the execution history lists it.
 *
 * The counts come from the report itself, so the view never recomputes a
 * summary the provider already published.
 */
export interface OuroborosRunSummary {
  readonly runId: OuroborosRunId
  readonly status: OuroborosRunStatus
  /** The status Ouroboros itself reported, kept for the unknown-state panel. */
  readonly remoteStatus?: string | undefined
  readonly envName: string
  /** Ouroboros user that started the run, whoever started it. */
  readonly triggeredBy?: string | undefined
  /** Owning reference stamped at creation; absent when nobody claimed the run. */
  readonly externalRef?: string | undefined
  readonly startedAt: string
  readonly finishedAt?: string | undefined
  readonly durationMs?: number | undefined
  readonly caseNames: readonly string[]
  readonly total: number
  readonly passed: number
  readonly failed: number
  readonly cleanupFailed: number
  readonly assertionTotal: number
  readonly assertionPassed: number
}

/**
 * One assertion evaluated inside an executed step.
 */
export interface OuroborosRunAssertion {
  readonly expression: string
  readonly status: 'passed' | 'failed'
  readonly message?: string | undefined
  readonly actual?: string | undefined
}

/**
 * One executed step of a case, as the report renders it.
 */
export interface OuroborosRunStep {
  readonly index: number
  readonly name: string
  readonly method: string
  readonly path: string
  readonly status: OuroborosRunStatus
  readonly statusCode?: number | undefined
  readonly durationMs?: number | undefined
  readonly error?: string | undefined
  readonly requestId?: string | undefined
  readonly requestUrl?: string | undefined
  readonly responsePreview?: string | undefined
  readonly iterations: number
  readonly assertions: readonly OuroborosRunAssertion[]
}

/**
 * One executed case inside a run report.
 */
export interface OuroborosRunCase {
  readonly caseId: string
  readonly caseName: string
  readonly status: OuroborosRunStatus
  readonly remoteStatus?: string | undefined
  readonly durationMs?: number | undefined
  readonly error?: string | undefined
  readonly cleanupStatus?: string | undefined
  readonly assertionTotal: number
  readonly assertionPassed: number
  readonly steps: readonly OuroborosRunStep[]
  readonly cleanup: readonly OuroborosRunStep[]
}

/**
 * Everything the test view renders for one run.
 */
export interface OuroborosRunReport {
  readonly summary: OuroborosRunSummary
  readonly cases: readonly OuroborosRunCase[]
  readonly environment: {
    readonly id: string
    readonly name: string
    readonly baseUrl?: string | undefined
  }
}

/**
 * Input accepted by the Workloom list-runs API.
 */
export interface ListOuroborosRunsInput {
  readonly limit?: number | undefined
  /**
   * Keep only runs stamped with this Task's reference.
   *
   * Defaults to false, so a caller that cannot stamp runs still sees the
   * unclaimed history of its own Ouroboros user.
   */
  readonly onlyTask?: boolean | undefined
}

/**
 * Provider failure category retained before Loom maps unknown errors.
 *
 * The code travels to the caller unchanged; Loom only collapses failures that
 * carry no declared code.
 */
export type OuroborosProviderErrorCode =
  | 'invalid_config'
  | 'invalid_input'
  | 'authentication_failed'
  | 'run_not_found'
  | 'remote_failed'
  | 'deadline_exceeded'

/**
 * Typed failure raised by the Ouroboros adapter; its code survives the Loom boundary.
 *
 * Extending the Loom error keeps the code on every failure path without a
 * wrapper each call site could forget.
 */
export class OuroborosProviderError extends LoomExtensionError {
  /**
   * @param code - provider-owned failure category.
   * @param message - caller-facing detail; never include credentials.
   */
  constructor(code: OuroborosProviderErrorCode, message: string) {
    super(code, message)
    this.name = 'OuroborosProviderError'
  }
}

/**
 * Business operations implemented by the real Ouroboros adapter.
 *
 * The extension binds these operations to its controlled APIs; the adapter stays
 * unaware of Session, Task and Loom policy.
 */
export interface OuroborosProvider {
  createRun(input: CreateOuroborosRunInput): Promise<OuroborosRun>
  getRun(runId: OuroborosRunId): Promise<OuroborosRun & Pick<OuroborosRunSummary, 'externalRef' | 'triggeredBy'>>
  listRuns(limit: number, externalRef?: string): Promise<readonly OuroborosRunSummary[]>
  getRunReport(runId: OuroborosRunId): Promise<OuroborosRunReport>
}
