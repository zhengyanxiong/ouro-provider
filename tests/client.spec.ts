import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ControlledApiDefinition, ExtensionCapability, LoomExtensionContext } from 'dsh-workloom/extensions'
import { LoomExtensionError } from 'dsh-workloom/extensions'
import { createOuroborosClient, parseOuroborosRun, validateOuroborosConfig } from '../src/client.ts'
import { OuroborosProviderError } from '../src/contract.ts'
import type { OuroborosRunId } from '../src/contract.ts'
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

function activateWith(providerConfig: OuroborosProfileConfig) {
  const definition = createOuroborosExtension(providerConfig)
  const apis = new Map<string, (input: unknown) => Promise<unknown>>()
  const context: LoomExtensionContext<OuroborosProfileConfig> = {
    extensionId: definition.id,
    config: providerConfig,
    registerCapability: (_capability: ExtensionCapability) => () => {},
    registerControlledApi<Input, Output>(api: ControlledApiDefinition<Input, Output>) {
      apis.set(api.method, async (input: unknown) => api.handle(api.parse(input)))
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
    expect([...apis.keys()].sort()).toEqual(['ouroboros.create-run', 'ouroboros.get-run'])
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
})
