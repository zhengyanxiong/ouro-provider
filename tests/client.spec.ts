import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.stubEnv('OURO_TEST_PASSWORD', 'synthetic-test-secret')
  vi.stubEnv('OURO_ABSENT_PASSWORD', undefined)
})
afterEach(() => vi.unstubAllEnvs())
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ControlledApiDefinition, ExtensionCapability, LoomExtensionCaller, LoomExtensionContext, LoomSessionId, LoomTaskId } from 'dsh-workloom/extensions'
import { LoomExtensionError } from 'dsh-workloom/extensions'
import { createOuroborosClient, parseOuroborosRun, validateOuroborosConfig } from '../src/client.ts'
import { OuroborosProviderError } from '../src/contract.ts'
import type { OuroborosProvider, OuroborosRunId, OuroborosRunReport, OuroborosRunSummary } from '../src/contract.ts'
import { createOuroborosExtension, parseOuroborosCreateInput } from '../src/index.ts'
import type { OuroborosProfileConfig } from '../src/index.ts'

const config = {
  baseUrl: 'http://127.0.0.1:8000/api/v1',
  envId: 'self_local',
  username: 'admin',
  passwordEnv: 'OURO_TEST_PASSWORD',
  deadlineMs: 5000,
}

const absentPasswordConfig: OuroborosProfileConfig = { ...config, passwordEnv: 'OURO_ABSENT_PASSWORD' }

const CALLER: LoomExtensionCaller = {
  sessionId: brandString<LoomSessionId>('session_a'),
  taskId: brandString<LoomTaskId>('task_1'),
}

/**
 * Activate the extension against a fake Loom host that records its methods.
 *
 * @param providerConfig - the profile configuration Loom would validate.
 * @param caller - the Session the recorded methods are invoked for.
 * @param createProvider - the adapter factory; defaults to the real HTTP client.
 * @returns the definition, its activation and the callable methods.
 */
function activateWith(
  providerConfig: OuroborosProfileConfig,
  caller: LoomExtensionCaller = CALLER,
  createProvider?: (config: OuroborosProfileConfig) => OuroborosProvider,
) {
  const definition = createOuroborosExtension(providerConfig, createProvider)
  const apis = new Map<string, (input: unknown) => Promise<unknown>>()
  const context: LoomExtensionContext<OuroborosProfileConfig> = {
    extensionId: definition.id,
    config: providerConfig,
    registerCapability: (_capability: ExtensionCapability) => () => {},
    registerControlledApi<Input, Output>(api: ControlledApiDefinition<Input, Output>) {
      apis.set(api.method, async (input: unknown) => api.handle(api.parse(input), caller))
      return () => { apis.delete(api.method) }
    },
  }
  return { definition, activation: definition.activate(context), apis }
}

describe('Ouroboros Provider', () => {
  it('validates config and rejects unknown fields', () => {
    expect(validateOuroborosConfig(config)).toEqual(config)
    expect(() => validateOuroborosConfig({ ...config, extra: true })).toThrow()
    expect(() => validateOuroborosConfig({ ...config, deadlineMs: 0 })).toThrow()
  })

  it('maps create input to the real Ouroboros run request', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200, headers: { 'set-cookie': 'session=secret; HttpOnly' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { run: { id: 'run_1', status: 'queued', scope: { case_ids: ['case_a'] } }, cases: [], plan: [], cleanup_failed_cases: [] } }), { status: 202 }))
    const client = createOuroborosClient(config, fetcher)
    await client.createRun({ caseName: 'case_a' })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls[1]?.[0]).toBe('http://127.0.0.1:8000/api/v1/runs')
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toEqual({ env_id: 'self_local', scope_type: 'cases', case_ids: ['case_a'] })
  })

  it('rejects unknown create fields before network execution', async () => {
    expect(() => parseOuroborosCreateInput({ caseName: 'case_a', unexpected: true })).toThrow(/input/)
  })

  it('logs in once and reuses the session for later calls', async () => {
    const runs = JSON.stringify({ data: { items: [] } })
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200, headers: { 'set-cookie': 'session=secret; HttpOnly' } }))
      .mockResolvedValueOnce(new Response(runs, { status: 200 }))
      .mockResolvedValueOnce(new Response(runs, { status: 200 }))
    const client = createOuroborosClient(config, fetcher)
    await client.listRuns(5)
    await client.listRuns(5)
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(String(fetcher.mock.calls[2]?.[0])).toBe('http://127.0.0.1:8000/api/v1/runs')
    expect(new Headers(fetcher.mock.calls[2]?.[1]?.headers).get('cookie')).toBe('session=secret')
  })

  it('logs in again after the server rejects a stale session', async () => {
    const runs = JSON.stringify({ data: { items: [] } })
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'stale' } }), { status: 200, headers: { 'set-cookie': 'session=old; HttpOnly' } }))
      .mockResolvedValueOnce(new Response('{}', { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'fresh' } }), { status: 200, headers: { 'set-cookie': 'session=new; HttpOnly' } }))
      .mockResolvedValueOnce(new Response(runs, { status: 200 }))
    const client = createOuroborosClient(config, fetcher)
    expect(await client.listRuns(5)).toEqual([])
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect(new Headers(fetcher.mock.calls[3]?.[1]?.headers).get('cookie')).toBe('session=new')
  })

  it('rejects an empty case name as typed invalid input', () => {
    expect(() => parseOuroborosCreateInput({ caseName: '' })).toThrow()
    expect(() => parseOuroborosCreateInput({ caseName: '' })).toThrowError(
      expect.objectContaining({ code: 'invalid_input' }),
    )
  })

  it('rejects unsupported variables at the extension boundary', () => {
    expect(() => parseOuroborosCreateInput({ caseName: 'case_a', variables: { env: 'test' } })).toThrow(/variables/)
    expect(() => parseOuroborosCreateInput({ caseName: 'case_a', variables: { env: 'test' } })).toThrowError(
      expect.objectContaining({ code: 'invalid_input' }),
    )
  })

  it('fails closed when variables are supplied through the registered API', async () => {
    const { apis } = activateWith(config)
    const create = apis.get('ouroboros.create-run')
    await expect(create?.({ caseName: 'case_a', variables: { env: 'test' } })).rejects.toThrow(/variables/)
  })

  it('activates without resolving the password environment', () => {
    expect(process.env.OURO_ABSENT_PASSWORD).toBeUndefined()
    const { definition, activation, apis } = activateWith(absentPasswordConfig)
    expect(definition.profileConfig).toEqual(absentPasswordConfig)
    expect([...apis.keys()].sort()).toEqual([
      'ouroboros.create-run',
      'ouroboros.get-report',
      'ouroboros.get-run',
      'ouroboros.list-runs',
      'ouroboros.task-ref',
    ])
    expect(activation.dispose).toBeTypeOf('function')
  })

  it('fails closed at call time when the password environment is unavailable', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const client = createOuroborosClient(absentPasswordConfig, fetcher)
    await expect(client.createRun({ caseName: 'case_a' })).rejects.toThrow(/password/i)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('names the missing password environment in the failure', async () => {
    const client = createOuroborosClient(absentPasswordConfig, vi.fn<typeof fetch>())
    await expect(client.createRun({ caseName: 'case_a' })).rejects.toThrow(/OURO_ABSENT_PASSWORD/)
  })

  it('declares provider failures as Loom extension failures with their own code', () => {
    const failure = new OuroborosProviderError('run_not_found', 'Ouroboros run was not found')
    expect(failure).toBeInstanceOf(LoomExtensionError)
    expect(failure.code).toBe('run_not_found')
  })

  it('maps and validates a real report response', () => {
    const run = parseOuroborosRun({
      run: { id: 'run_1', status: 'passed', env_id: 'self_local', scope: { case_ids: ['case_a'] } },
      cases: [], plan: [], cleanup_failed_cases: [],
    })
    expect(run).toMatchObject({ runId: 'run_1', caseName: 'case_a', status: 'passed', variables: {} })
  })

  it('reads one run report over a session cookie', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200, headers: { 'set-cookie': 'session=secret; HttpOnly' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { run: { id: 'run_9', status: 'passed', scope: { case_ids: ['case_a'] } } } }), { status: 200 }))
    const client = createOuroborosClient(config, fetcher)
    await expect(client.getRun(brandString<OuroborosRunId>('run_9'))).resolves.toMatchObject({ runId: 'run_9', status: 'passed' })
    expect(fetcher.mock.calls[1]?.[0]).toBe('http://127.0.0.1:8000/api/v1/runs/run_9')
  })

  it('reports an authentication failure with its own code', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 401 }))
    const client = createOuroborosClient(config, fetcher)
    await expect(client.createRun({ caseName: 'case_a' })).rejects.toMatchObject({ code: 'authentication_failed' })
  })

  it('reports a missing run with its own code', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200, headers: { 'set-cookie': 'session=secret' } }))
      .mockResolvedValueOnce(new Response('', { status: 404 }))
    const client = createOuroborosClient(config, fetcher)
    await expect(client.getRun(brandString<OuroborosRunId>('run_missing'))).rejects.toMatchObject({ code: 'run_not_found' })
  })

  it('reports an exceeded deadline with its own code', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new DOMException('deadline', 'TimeoutError'))
    const client = createOuroborosClient(config, fetcher)
    await expect(client.createRun({ caseName: 'case_a' })).rejects.toMatchObject({ code: 'deadline_exceeded' })
  })

  it('reports a transport failure with its own code', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('connect ECONNREFUSED'))
    const client = createOuroborosClient(config, fetcher)
    await expect(client.createRun({ caseName: 'case_a' })).rejects.toMatchObject({ code: 'remote_failed' })
  })

  it('lists recent runs and trims them to the requested limit', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200, headers: { 'set-cookie': 'session=secret' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: {
          items: [
            { id: 'run_1', status: 'passed', env_name: 'self-master', started_at: '2026-11-28T02:11:07Z', total: 1, passed: 1, failed: 0, assertion_total: 8, assertion_passed: 8, case_names: [{ case_id: 'case_a', case_name: '订单链路' }] },
            { id: 'run_2', status: 'failed', env_name: 'self-master', started_at: '2026-11-28T03:11:07Z', total: 1, passed: 0, failed: 1, assertion_total: 4, assertion_passed: 2, case_names: [] },
          ],
        },
      }), { status: 200 }))
    const client = createOuroborosClient(config, fetcher)
    const runs = await client.listRuns(1)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ runId: 'run_1', status: 'passed', assertionPassed: 8 })
    expect(runs[0]?.caseNames).toEqual(['订单链路'])
    expect(fetcher.mock.calls[1]?.[0]).toBe('http://127.0.0.1:8000/api/v1/runs')
  })

  it('maps a run report with its cases and environment', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200, headers: { 'set-cookie': 'session=secret' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: {
          run: { id: 'run_9', status: 'passed', env_name: 'iems_boi', assertion_total: 8, assertion_passed: 8 },
          cases: [
            { case_id: 'case_a', case_name: '订单链路', status: 'passed', duration_ms: 342, assertion_total: 8, assertion_passed: 8, cleanup_status: 'passed' },
            { case_id: 'case_b', case_name: '订单失败', status: 'failed', error_summary: 'status == 201 failed', assertion_total: 2, assertion_passed: 1 },
          ],
          environment: { id: 'boi_workspace', name: 'iems_boi', base_url: 'https://boi.example.com' },
        },
      }), { status: 200 }))
    const client = createOuroborosClient(config, fetcher)
    const report = await client.getRunReport(brandString<OuroborosRunId>('run_9'))
    expect(report.summary).toMatchObject({ runId: 'run_9', status: 'passed', assertionPassed: 8 })
    expect(report.cases).toHaveLength(2)
    expect(report.cases[0]).toMatchObject({ caseId: 'case_a', status: 'passed', assertionTotal: 8 })
    expect(report.cases[1]).toMatchObject({ caseId: 'case_b', status: 'failed', error: 'status == 201 failed' })
    expect(report.environment).toMatchObject({ name: 'iems_boi', baseUrl: 'https://boi.example.com' })
  })

  it('maps executed steps, their assertions and the cleanup steps', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200, headers: { 'set-cookie': 'session=secret' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: {
          run: { id: 'run_7', status: 'passed', assertion_total: 3, assertion_passed: 3 },
          cases: [{
            case_id: 'case_a',
            case_name: '健康检查',
            status: 'passed',
            cleanup_status: 'passed',
            result: {
              steps: [{
                index: 0,
                name: '公共健康检查',
                method: 'GET',
                path: '/system/health',
                status: 'passed',
                status_code: 200,
                duration_ms: 22,
                request_id: 'req_1',
                response_preview: '{"code":"OK"}',
                assertions: [{ expression: 'status == 200', status: 'passed', message: '通过', actual: 'True' }],
              }],
              cleanup_steps: [{ index: 0, name: '退出自测会话', method: 'POST', path: '/auth/logout', status: 'passed', status_code: 200 }],
            },
          }],
        },
      }), { status: 200 }))
    const client = createOuroborosClient(config, fetcher)
    const report = await client.getRunReport(brandString<OuroborosRunId>('run_7'))
    expect(report.cases[0]?.steps[0]).toMatchObject({
      name: '公共健康检查',
      method: 'GET',
      path: '/system/health',
      statusCode: 200,
      durationMs: 22,
      requestId: 'req_1',
      assertions: [{ expression: 'status == 200', status: 'passed', actual: 'True' }],
    })
    expect(report.cases[0]?.cleanup[0]).toMatchObject({ name: '退出自测会话', status: 'passed' })
    expect(report.cases[0]?.cleanupStatus).toBe('passed')
  })

  it('renders the plan steps of a case that has not executed yet', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200, headers: { 'set-cookie': 'session=secret' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: {
          run: { id: 'run_8', status: 'running' },
          cases: [{ case_id: 'case_a', case_name: '订单链路', status: 'running', result: { steps: [] } }],
          plan: [{ case_id: 'case_a', steps: [{ index: 0, name: '创建订单', method: 'POST', path: '/api/orders' }] }],
        },
      }), { status: 200 }))
    const client = createOuroborosClient(config, fetcher)
    const report = await client.getRunReport(brandString<OuroborosRunId>('run_8'))
    expect(report.cases[0]?.steps[0]).toMatchObject({ name: '创建订单', method: 'POST', status: 'queued', assertions: [] })
  })

  it('maps an inconclusive terminal status to unknown and keeps the remote name', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200, headers: { 'set-cookie': 'session=secret' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: {
          items: [
            { id: 'run_t', status: 'timed_out', env_name: 'self_local', started_at: '2026-11-28T03:00:00Z', total: 1 },
            { id: 'run_c', status: 'cancelled', env_name: 'self_local', started_at: '2026-11-28T03:00:00Z', total: 1 },
            { id: 'run_f', status: 'failed', env_name: 'self_local', started_at: '2026-11-28T03:00:00Z', total: 1 },
          ],
        },
      }), { status: 200 }))
    const client = createOuroborosClient(config, fetcher)
    const runs = await client.listRuns(5)
    expect(runs.map(run => run.status)).toEqual(['unknown', 'unknown', 'failed'])
    expect(runs[0]?.remoteStatus).toBe('timed_out')
  })

  it('keeps a skipped step out of the failure count', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200, headers: { 'set-cookie': 'session=secret' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: {
          run: { id: 'run_s', status: 'cancelled' },
          cases: [{
            case_id: 'case_a',
            case_name: '订单链路',
            status: 'cancelled',
            result: {
              steps: [
                { index: 0, name: '创建订单', method: 'POST', path: '/api/orders', status: 'passed' },
                { index: 1, name: '查询订单', method: 'GET', path: '/api/orders/1', status: 'skipped' },
              ],
            },
          }],
        },
      }), { status: 200 }))
    const client = createOuroborosClient(config, fetcher)
    const report = await client.getRunReport(brandString<OuroborosRunId>('run_s'))
    expect(report.summary.status).toBe('unknown')
    expect(report.cases[0]?.steps.map(step => step.status)).toEqual(['passed', 'not_run'])
  })

  it('reports a malformed run list as a remote failure', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200, headers: { 'set-cookie': 'session=secret' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { items: 'nope' } }), { status: 200 }))
    const client = createOuroborosClient(config, fetcher)
    await expect(client.listRuns(5)).rejects.toMatchObject({ code: 'remote_failed' })
  })

  it('rejects an out-of-range history limit before network execution', async () => {
    const { apis } = activateWith(config)
    await expect(apis.get('ouroboros.list-runs')?.({ limit: 0 })).rejects.toThrow(/limit/)
    await expect(apis.get('ouroboros.list-runs')?.({ limit: 51 })).rejects.toThrow(/limit/)
  })

  it('attributes runs by Task reference, then by user for unclaimed runs', async () => {
    const summary = (runId: string, triggeredBy?: string, externalRef?: string): OuroborosRunSummary => ({
      runId: brandString<OuroborosRunId>(runId),
      status: 'passed',
      triggeredBy,
      externalRef,
      envName: 'self_local',
      startedAt: '2026-11-28T03:00:00Z',
      caseNames: [runId],
      total: 1,
      passed: 1,
      failed: 0,
      cleanupFailed: 0,
      assertionTotal: 1,
      assertionPassed: 1,
    })
    const all = [
      summary('run_mine'),
      summary('run_task', 'admin', 'loom:task_1'),
      summary('run_other_task', 'admin', 'loom:task_2'),
      summary('run_cli', 'admin'),
      summary('run_foreign', 'someone'),
    ]
    const fakeProvider: OuroborosProvider = {
      createRun: async input => ({
        runId: brandString<OuroborosRunId>('run_mine'),
        caseName: input.caseName,
        status: 'queued',
        variables: {},
      }),
      getRun: async runId => ({ ...all.find(run => run.runId === runId), runId, caseName: 'case_a', status: 'passed', variables: {} }),
      listRuns: async (_limit, externalRef) => externalRef === undefined
        ? all
        : all.filter(run => run.externalRef === externalRef),
      getRunReport: async runId => ({
        summary: all.find(run => run.runId === runId) ?? summary(runId, 'admin', 'loom:task_1'),
        cases: [],
        environment: { id: 'self_local', name: '本地' },
      }),
    }
    const reads = vi.spyOn(fakeProvider, 'listRuns')
    const mine = activateWith(config, CALLER, () => fakeProvider)
    await expect(mine.apis.get('ouroboros.get-report')?.({ runId: 'archived' })).resolves.toMatchObject({ summary: { runId: 'archived' } })
    expect(reads).not.toHaveBeenCalled()
    await expect(mine.apis.get('ouroboros.get-run')?.({ runId: 'run_other_task' })).rejects.toMatchObject({ code: 'run_not_found' })
    await expect(mine.apis.get('ouroboros.get-run')?.({ runId: 'run_cli' })).resolves.toMatchObject({ caseName: 'case_a' })
    await mine.apis.get('ouroboros.list-runs')?.({ onlyTask: true })
    expect(reads).toHaveBeenCalledTimes(1)
    await mine.apis.get('ouroboros.create-run')?.({ caseName: 'case_a' })
    expect(await mine.apis.get('ouroboros.list-runs')?.({ limit: 20 }))
      .toEqual([summary('run_task', 'admin', 'loom:task_1'), summary('run_mine'), summary('run_cli', 'admin')])
    expect(await mine.apis.get('ouroboros.list-runs')?.({ limit: 20, onlyTask: true }))
      .toEqual([summary('run_task', 'admin', 'loom:task_1'), summary('run_mine')])
    const newest = { ...summary('run_new', 'admin'), startedAt: '2026-12-01T00:00:00Z' }
    all.unshift(newest)
    expect(await mine.apis.get('ouroboros.list-runs')?.({ limit: 1 })).toEqual([newest])
    all.shift()
    const mineIndex = all.findIndex(run => run.runId === 'run_mine')
    all[mineIndex] = summary('run_mine', 'admin', 'loom:other')
    for (const method of ['ouroboros.get-run', 'ouroboros.get-report']) {
      await expect(mine.apis.get(method)?.({ runId: 'run_mine' })).rejects.toMatchObject({ code: 'run_not_found' })
    }
    expect(await mine.apis.get('ouroboros.list-runs')?.({ onlyTask: true })).toEqual([summary('run_task', 'admin', 'loom:task_1')])
    all[mineIndex] = summary('run_mine')
    expect(await mine.apis.get('ouroboros.task-ref')?.({})).toEqual({ ref: 'loom:task_1' })

    const other = activateWith(config, {
      sessionId: brandString<LoomSessionId>('session_b'),
      taskId: brandString<LoomTaskId>('task_2'),
    }, () => fakeProvider)
    expect(await other.apis.get('ouroboros.list-runs')?.({ limit: 20 }))
      .toEqual([summary('run_other_task', 'admin', 'loom:task_2'), summary('run_cli', 'admin')])
    await expect(other.apis.get('ouroboros.get-report')?.({ runId: 'run_mine' }))
      .rejects.toMatchObject({ code: 'run_not_found' })
    await expect(other.apis.get('ouroboros.get-report')?.({ runId: 'run_task' }))
      .rejects.toMatchObject({ code: 'run_not_found' })
    const shared = await other.apis.get('ouroboros.get-report')?.({ runId: 'run_cli' }) as OuroborosRunReport | undefined
    expect(shared?.summary.runId).toBe('run_cli')
  })

  it('stamps the Task reference on runs the extension creates', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { token: 'ignored' } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { run: { id: 'run_1', status: 'queued', scope: { case_ids: ['case_a'] } }, cases: [], plan: [], cleanup_failed_cases: [] } }), { status: 202 }))
    const { apis } = activateWith(config, CALLER, providerConfig => createOuroborosClient(providerConfig, fetcher))
    await apis.get('ouroboros.create-run')?.({ caseName: 'case_a' })
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toEqual({
      env_id: 'self_local',
      scope_type: 'cases',
      case_ids: ['case_a'],
      external_ref: 'loom:task_1',
    })
  })
})
