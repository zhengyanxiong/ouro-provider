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
}

/**
 * Workloom-compatible run status.
 *
 * Ouroboros has more terminal states than Workloom models; every terminal state
 * other than `passed` maps to `failed` and keeps its original name in `error`.
 */
export type OuroborosRunStatus = 'queued' | 'running' | 'passed' | 'failed'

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
  getRun(runId: OuroborosRunId): Promise<OuroborosRun>
}
