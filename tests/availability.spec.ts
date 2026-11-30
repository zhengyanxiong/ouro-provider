import { expect, it } from 'vitest'
import { resolveBinding } from '../src/client/dsh.ts'
import type { CatalogSnapshotLike, LoomRemoteFace } from '../src/client/dsh.ts'

/**
 * Build the smallest Remote face that answers one snapshot.
 *
 * @param snapshot - the catalog the fake Remote returns.
 * @returns the Remote namespace the resolver reads.
 */
function remoteWith(snapshot: CatalogSnapshotLike): LoomRemoteFace {
  return {
    snapshot: async () => ({ ok: true, value: snapshot }),
    callExtension: async () => ({ ok: false, error: { code: 'unused', message: 'unused' } }),
  }
}

const bound = (extensions?: CatalogSnapshotLike['extensions'], taskExtensions?: CatalogSnapshotLike['extensions']): CatalogSnapshotLike => ({
  ...(extensions === undefined ? {} : { extensions }),
  tasks: [{
    id: 'task_1',
    attempts: [{ sessionIds: ['session_a'] }],
    ...(taskExtensions === undefined ? {} : { extensions: taskExtensions }),
  }],
})

it('lets the task entry win over the catalog entry', async () => {
  const binding = await resolveBinding(remoteWith(bound({ ouroboros: { enabled: true } }, { ouroboros: { enabled: false } })), 'session_a', 'ouroboros')
  expect(binding).toEqual({ taskId: 'task_1', availability: { enabled: false, source: 'task' } })
})

it('falls back to the catalog entry when the task has no override', async () => {
  const binding = await resolveBinding(remoteWith(bound({ ouroboros: { enabled: false } })), 'session_a', 'ouroboros')
  expect(binding.availability).toEqual({ enabled: false, source: 'global' })
})

it('defaults to enabled when neither layer records a decision', async () => {
  const binding = await resolveBinding(remoteWith(bound()), 'session_a', 'ouroboros')
  expect(binding.availability).toEqual({ enabled: true, source: 'default' })
})

it('rejects a session no task claims', async () => {
  await expect(resolveBinding(remoteWith(bound()), 'session_other', 'ouroboros')).rejects.toThrow('not bound')
})

it('does not dispatch reads when the current binding disables the extension', async () => {
  let calls = 0
  const remote: LoomRemoteFace = {
    snapshot: async () => ({ ok: true, value: bound({ ouroboros: { enabled: false } }) }),
    callExtension: async () => { calls++; return { ok: true, value: { value: '[]' } } },
  }
  const { createBridge } = await import('../src/client/dsh.ts')
  await expect(createBridge(remote, 'session_a').listRuns(20, true)).rejects.toThrow('extension_disabled')
  expect(calls).toBe(0)
})
