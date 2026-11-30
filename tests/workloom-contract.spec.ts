import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { LoomExtensionHost, LoomSessionId, LoomTaskId } from 'dsh-workloom/extensions'
import { afterEach, expect, it, vi } from 'vitest'
import { createOuroborosClient } from '../src/client.ts'
import { createOuroborosExtension } from '../src/index.ts'

afterEach(() => vi.unstubAllEnvs())

it('dispatches attributed runs through the installed Workloom checkout with its trusted caller', async () => {
  vi.stubEnv('HOST_CONTRACT_TEST_PASSWORD', 'synthetic-test-secret')
  // Only this integration test uses the host implementation, resolved from the actual peer.
  const root = dirname(fileURLToPath(import.meta.resolve('dsh-workloom/package.json')))
  const hostModule = pathToFileURL(join(root, 'src', 'host', 'extension-host.ts')).href
  const { createLoomExtensionHost }: { createLoomExtensionHost(): LoomExtensionHost } = await import(/* @vite-ignore */ hostModule)
  const host = createLoomExtensionHost()
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = new URL(String(url)).pathname
    const run = { id: 'run_1', status: 'passed', external_ref: 'loom:t1', scope: { case_ids: ['case-a'] } }
    if (path.endsWith('/auth/login')) return Response.json({}, { headers: { 'set-cookie': 'session=fixture' } })
    if (init?.method === 'POST') {
      expect(JSON.parse(String(init.body))).toMatchObject({ external_ref: 'loom:t1', case_ids: ['case-a'] })
      return Response.json({ data: { run } })
    }
    if (path.endsWith('/runs')) return Response.json({ data: { items: [run] } })
    expect(path).toBe('/api/v1/runs/run_1')
    return Response.json({ data: { run } })
  })
  const extension = createOuroborosExtension({ baseUrl: 'http://localhost/api/v1', envId: 'local', username: 'test', passwordEnv: 'HOST_CONTRACT_TEST_PASSWORD', deadlineMs: 1000 }, cfg => createOuroborosClient(cfg, fetcher))
  const sessionId = brandString<LoomSessionId>('s1')
  const taskId = brandString<LoomTaskId>('t1')
  const call = { extensionId: extension.id, sessionId, taskId, method: 'ouroboros.task-ref', input: {}, enabled: true }
  try {
    host.register(extension)
    host.bindSession({ sessionId, taskId })
    await expect(host.callExtension(call)).resolves.toEqual({ ref: 'loom:t1' })
    await expect(host.callExtension({ ...call, method: 'ouroboros.create-run', input: { caseName: 'case-a' } })).resolves.toMatchObject({ runId: 'run_1' })
    await expect(host.callExtension({ ...call, method: 'ouroboros.list-runs', input: { onlyTask: true } })).resolves.toMatchObject([{ runId: 'run_1' }])
    fetcher.mockClear()
    await expect(host.callExtension({ ...call, method: 'ouroboros.get-report', input: { runId: 'run_1' } })).resolves.toMatchObject({ summary: { runId: 'run_1' } })
    expect(fetcher).toHaveBeenCalledTimes(1)
    await expect(host.callExtension({ ...call, enabled: false })).rejects.toMatchObject({ code: 'extension_disabled' })
  } finally {
    await host.dispose()
  }
})
