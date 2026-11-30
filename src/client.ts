import { brandString } from '@deepseek-ai/dsh-brand'
import type { OuroborosConfig, OuroborosProvider, OuroborosRun, OuroborosRunId, OuroborosRunStatus } from './contract.ts'
import { OuroborosProviderError } from './contract.ts'
import { isRecord } from './parse.ts'
import { parseRunReport, parseRunSummaries, runAttribution } from './report.ts'

const RUN_STATUSES = new Set(['queued', 'running', 'passed', 'failed', 'cancelled', 'timed_out', 'exhausted', 'error'])
/**
 * Validate profile-owned Ouroboros connection settings.
 *
 * Validation happens once, when the profile configuration enters the provider;
 * every later layer trusts the typed result.
 *
 * @param value - the profile configuration taken from the bundle patch.
 * @returns the normalized configuration, with the trailing slash removed.
 * @throws OuroborosProviderError with `invalid_config` when a field is unusable.
 */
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

/**
 * Validate and map one Ouroboros report into the Workloom run contract.
 *
 * The report is external data: shape, status vocabulary and case scope are all
 * checked here, and nothing downstream re-validates them.
 *
 * @param value - the decoded `data` field of an Ouroboros run response.
 * @returns the run in Workloom terms.
 * @throws OuroborosProviderError with `remote_failed` when the report is malformed.
 */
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

/**
 * Create a cookie-session Ouroboros client with bounded requests.
 *
 * Credentials are resolved per call from the named environment variable, so
 * activation never needs the secret and a rotated value is picked up on the next
 * call.
 *
 * @param config - profile configuration, already validated at the profile boundary.
 * @param fetcher - HTTP implementation, injectable so tests never reach the network.
 * @returns the provider operations the extension binds to its controlled APIs.
 */
export function createOuroborosClient(config: OuroborosConfig, fetcher: typeof fetch = fetch): OuroborosProvider {
  let cookie: string | undefined
  const request = async (path: string, init: RequestInit): Promise<unknown> => {
    const headers = new Headers(init.headers)
    headers.set('accept', 'application/json')
    if (cookie !== undefined) headers.set('cookie', cookie)
    let response: Response
    try { response = await fetcher(`${config.baseUrl}${path}`, { ...init, headers, signal: AbortSignal.timeout(config.deadlineMs) }) } catch (error) {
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
  /**
   * Log in only when no session cookie is held.
   *
   * Logging in before every request costs a whole round trip, and the Tests tab
   * pays it again for each selection. Concurrent callers share one attempt; the
   * cookie is cleared only when the server rejects it.
   */
  let loginPending: Promise<void> | undefined
  const ensureLogin = async (): Promise<void> => {
    if (cookie !== undefined) return
    if (loginPending === undefined) {
      const pending = login()
      loginPending = pending
      void pending.then(
        () => { if (loginPending === pending) loginPending = undefined },
        () => { if (loginPending === pending) loginPending = undefined },
      )
    }
    await loginPending
  }
  /**
   * Run one authenticated call, retrying once with a fresh session.
   *
   * @param call - the request to send once the session exists.
   * @returns the decoded response body.
   */
  const withSession = async (call: () => Promise<unknown>): Promise<unknown> => {
    await ensureLogin()
    try {
      return await call()
    } catch (error) {
      if (!(error instanceof OuroborosProviderError) || error.code !== 'authentication_failed') throw error
      cookie = undefined
      await ensureLogin()
      return await call()
    }
  }
  return {
    async createRun(input) {
      const payload: Record<string, unknown> = { env_id: config.envId, scope_type: 'cases', case_ids: [input.caseName] }
      if (input.externalRef !== undefined) payload.external_ref = input.externalRef
      const body = await withSession(() => request('/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }))
      if (!isRecord(body) || !('data' in body)) throw new OuroborosProviderError('remote_failed', 'Ouroboros create response is invalid')
      return parseOuroborosRun(body.data)
    },
    async getRun(runId) {
      const body = await withSession(() => request(`/runs/${encodeURIComponent(runId)}`, { method: 'GET' }))
      if (!isRecord(body) || !isRecord(body.data) || !isRecord(body.data.run)) throw new OuroborosProviderError('remote_failed', 'Ouroboros get response is invalid')
      return { ...parseOuroborosRun(body.data), ...runAttribution(body.data.run) }
    },
    async listRuns(limit, externalRef) {
      const path = externalRef === undefined ? '/runs' : `/runs?external_ref=${encodeURIComponent(externalRef)}`
      return parseRunSummaries(await withSession(() => request(path, { method: 'GET' }))).slice(0, limit)
    },
    async getRunReport(runId) {
      return parseRunReport(await withSession(() => request(`/runs/${encodeURIComponent(runId)}`, { method: 'GET' })))
    },
  }
}
