import { brandString } from '@deepseek-ai/dsh-brand'
import type { CreateOuroborosRunInput, OuroborosConfig, OuroborosProvider, OuroborosRun, OuroborosRunId, OuroborosRunStatus } from './contract.ts'
import { OuroborosProviderError } from './contract.ts'

const RUN_STATUSES = new Set(['queued', 'running', 'passed', 'failed', 'cancelled', 'timed_out', 'exhausted', 'error'])
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const invalid = (message: string): OuroborosProviderError => new OuroborosProviderError('invalid_input', message)

/** Validate profile-owned Ouroboros connection settings. */
export function validateOuroborosConfig(value: unknown): OuroborosConfig {
  if (!isRecord(value) || Object.keys(value).some(key => !['baseUrl', 'envId', 'username', 'passwordEnv', 'deadlineMs'].includes(key))) {
    throw new OuroborosProviderError('invalid_config', 'Ouroboros config has unknown fields')
  }
  if (typeof value.baseUrl !== 'string' || !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//.test(value.baseUrl)) throw new OuroborosProviderError('invalid_config', 'baseUrl must be HTTPS or local HTTP')
  if (typeof value.envId !== 'string' || value.envId.length === 0 || value.envId.length > 64) throw new OuroborosProviderError('invalid_config', 'envId is invalid')
  if (typeof value.username !== 'string' || value.username.length === 0) throw new OuroborosProviderError('invalid_config', 'username is invalid')
  if (typeof value.passwordEnv !== 'string' || value.passwordEnv.length === 0 || !/^[A-Z_][A-Z0-9_]*$/.test(value.passwordEnv)) throw new OuroborosProviderError('invalid_config', 'passwordEnv is invalid')
  if (typeof value.deadlineMs !== 'number' || !Number.isSafeInteger(value.deadlineMs) || value.deadlineMs < 100 || value.deadlineMs > 300_000) throw new OuroborosProviderError('invalid_config', 'deadlineMs is invalid')
  return { baseUrl: value.baseUrl.replace(/\/$/, ''), envId: value.envId, username: value.username, passwordEnv: value.passwordEnv, deadlineMs: value.deadlineMs }
}

function parseInput(input: CreateOuroborosRunInput): void {
  if (Object.keys(input).some(key => key !== 'caseName' && key !== 'variables')) throw invalid('create input has unknown fields')
  if (input.caseName.length === 0 || input.caseName.length > 200) throw invalid('caseName is invalid')
  if (input.variables !== undefined && Object.keys(input.variables).length > 0) throw invalid('variables are not supported by Ouroboros runs')
}

/** Validate and map one Ouroboros report into the Workloom run contract. */
export function parseOuroborosRun(value: unknown): OuroborosRun {
  if (!isRecord(value) || !isRecord(value.run)) throw new OuroborosProviderError('remote_failed', 'Ouroboros response is invalid')
  const run = value.run
  if (typeof run.id !== 'string' || typeof run.status !== 'string' || !RUN_STATUSES.has(run.status)) throw new OuroborosProviderError('remote_failed', 'Ouroboros run fields are invalid')
  const scope = isRecord(run.scope) ? run.scope : undefined
  const caseIds = scope?.case_ids
  if (!Array.isArray(caseIds) || caseIds.length !== 1 || typeof caseIds[0] !== 'string') throw new OuroborosProviderError('remote_failed', 'Ouroboros run scope is invalid')
  const status: OuroborosRunStatus = run.status === 'passed' ? 'passed' : run.status === 'queued' ? 'queued' : run.status === 'running' ? 'running' : 'failed'
  return { runId: brandString<OuroborosRunId>(run.id), caseName: caseIds[0], status, variables: {}, ...(status === 'failed' ? { error: `Ouroboros run status: ${run.status}` } : {}) }
}

function deadlineSignal(deadlineMs: number): AbortSignal {
  return AbortSignal.timeout(deadlineMs)
}

/** Create a cookie-session Ouroboros client with bounded requests. */
export function createOuroborosClient(configInput: OuroborosConfig, fetcher: typeof fetch = fetch): OuroborosProvider {
  const config = validateOuroborosConfig(configInput)
  let cookie: string | undefined
  const request = async (path: string, init: RequestInit): Promise<unknown> => {
    const headers = new Headers(init.headers)
    headers.set('accept', 'application/json')
    if (cookie !== undefined) headers.set('cookie', cookie)
    let response: Response
    try { response = await fetcher(`${config.baseUrl}${path}`, { ...init, headers, signal: deadlineSignal(config.deadlineMs) }) } catch (error) {
      if (error instanceof DOMException && error.name === 'TimeoutError') throw new OuroborosProviderError('deadline_exceeded', 'Ouroboros request exceeded its deadline')
      throw new OuroborosProviderError('remote_failed', 'Ouroboros request failed')
    }
    const body: unknown = await response.json().catch(() => undefined)
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new OuroborosProviderError('authentication_failed', 'Ouroboros authentication failed')
      if (response.status === 404) throw new OuroborosProviderError('run_not_found', 'Ouroboros run was not found')
      throw new OuroborosProviderError('remote_failed', `Ouroboros returned HTTP ${response.status}`)
    }
    const setCookie = response.headers.get('set-cookie')
    if (setCookie !== null) cookie = setCookie.split(';', 1)[0]
    return body
  }
  const login = async (): Promise<void> => {
    const password = process.env[config.passwordEnv]
    if (password === undefined || password.length === 0) throw new OuroborosProviderError('invalid_config', `Ouroboros password environment is unavailable: ${config.passwordEnv}`)
    await request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: config.username, password }) })
  }
  return {
    async createRun(input) {
      parseInput(input)
      await login()
      const body = await request('/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ env_id: config.envId, scope_type: 'cases', case_ids: [input.caseName] }) })
      if (!isRecord(body) || !('data' in body)) throw new OuroborosProviderError('remote_failed', 'Ouroboros create response is invalid')
      return parseOuroborosRun(body.data)
    },
    async getRun(runId) {
      await login()
      const body = await request(`/runs/${encodeURIComponent(runId)}`, { method: 'GET' })
      if (!isRecord(body) || !('data' in body)) throw new OuroborosProviderError('remote_failed', 'Ouroboros get response is invalid')
      return parseOuroborosRun(body.data)
    },
  }
}
