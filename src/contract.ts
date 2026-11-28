import type { Branded } from '@deepseek-ai/dsh-brand'
import { LoomExtensionError } from 'dsh-workloom/extensions'

/** Opaque Ouroboros run identity. */
export type OuroborosRunId = Branded<'ouroboros.run.id'>

/** Provider configuration owned by the profile, never by a task request. */
export interface OuroborosConfig {
  readonly baseUrl: string
  readonly envId: string
  readonly username: string
  readonly passwordEnv: string
  readonly deadlineMs: number
}

/** Input accepted by the Workloom create-run API. */
export interface CreateOuroborosRunInput {
  readonly caseName: string
  readonly variables?: Readonly<Record<string, string>> | undefined
}

/** Workloom-compatible run status. */
export type OuroborosRunStatus = 'queued' | 'running' | 'passed' | 'failed'

/** Workloom-compatible run result. */
export interface OuroborosRun {
  readonly runId: OuroborosRunId
  readonly caseName: string
  readonly status: OuroborosRunStatus
  readonly variables: Readonly<Record<string, string>>
  readonly error?: string | undefined
}

/** Provider failure category retained before Loom maps unknown errors. */
export type OuroborosProviderErrorCode =
  | 'invalid_config'
  | 'invalid_input'
  | 'authentication_failed'
  | 'run_not_found'
  | 'remote_failed'
  | 'deadline_exceeded'

/** Typed failure raised by the Ouroboros adapter; its code survives the Loom boundary. */
export class OuroborosProviderError extends LoomExtensionError {
  constructor(code: OuroborosProviderErrorCode, message: string) {
    super(code, message)
    this.name = 'OuroborosProviderError'
  }
}

/** Business operations implemented by the real Ouroboros adapter. */
export interface OuroborosProvider {
  createRun(input: CreateOuroborosRunInput): Promise<OuroborosRun>
  getRun(runId: OuroborosRunId): Promise<OuroborosRun>
}
