import { expect, it } from 'vitest'
import { createBridge } from '../src/client/dsh.ts'
import type { CatalogSnapshotLike, LoomRemoteFace } from '../src/client/dsh.ts'

const snapshot: CatalogSnapshotLike = {
  tasks: [{ id: 'task_1', attempts: [{ sessionIds: ['session_a'] }] }],
}

/** A finished run: its report can never change, so one read must serve them all. */
const report = (status: string): string => JSON.stringify({
  summary: {
    runId: 'run_1',
    status,
    caseNames: ['case_a'],
    envName: '本地',
    startedAt: '2026-11-30T09:00:00Z',
    finishedAt: status === 'running' ? undefined : '2026-11-30T09:00:05Z',
    total: 1,
    passed: status === 'passed' ? 1 : 0,
    failed: 0,
    assertionPassed: 4,
  },
  environment: { id: 'self_local', name: '本地' },
  cases: [],
})

/**
 * Build a Remote face that records every extension call.
 *
 * @param body - the payload `ouroboros.get-report` answers with.
 * @returns the Remote namespace plus the call log.
 */
function remoteWith(body: string): { remote: LoomRemoteFace; calls: string[] } {
  const calls: string[] = []
  const remote: LoomRemoteFace = {
    snapshot: async () => ({ ok: true, value: snapshot }),
    callExtension: async request => {
      calls.push(request.method)
      return { ok: true, value: { value: body } }
    },
  }
  return { remote, calls }
}

it('reads a finished report once and serves the next selection from memory', async () => {
  const { remote, calls } = remoteWith(report('passed'))
  const bridge = createBridge(remote, 'session_a')
  const first = await bridge.getReport('run_1')
  const second = await bridge.getReport('run_1')
  expect(first).toEqual(second)
  expect(calls.filter(method => method === 'ouroboros.get-report')).toHaveLength(1)
})

it('shares one read between a prefetch and a selection of the same run', async () => {
  const { remote, calls } = remoteWith(report('passed'))
  const bridge = createBridge(remote, 'session_a')
  const [prefetched, selected] = await Promise.all([bridge.getReport('run_1'), bridge.getReport('run_1')])
  expect(prefetched).toEqual(selected)
  expect(calls.filter(method => method === 'ouroboros.get-report')).toHaveLength(1)
})

it('does not serve a cached report after the task disables the extension', async () => {
  const { remote, calls } = remoteWith(report('passed'))
  const bridge = createBridge(remote, 'session_a')
  await bridge.getReport('run_1')
  remote.snapshot = async () => ({ ok: true, value: { ...snapshot, extensions: { ouroboros: { enabled: false } } } })
  await bridge.availability(true)
  await expect(bridge.getReport('run_1')).rejects.toThrow('extension_disabled')
  expect(calls).toHaveLength(1)
})

it('re-reads a run that is still running', async () => {
  const { remote, calls } = remoteWith(report('running'))
  const bridge = createBridge(remote, 'session_a')
  await bridge.getReport('run_1')
  await bridge.getReport('run_1')
  expect(calls.filter(method => method === 'ouroboros.get-report')).toHaveLength(2)
})
