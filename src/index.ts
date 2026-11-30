import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import type {
  ControlledApiDefinition,
  ExtensionCapability,
  LoomExtensionContext,
  LoomExtensionDefinition,
  LoomExtensionId,
  LoomExtensionRegistrar,
} from 'dsh-workloom/extensions'
import { createOuroborosClient, validateOuroborosConfig } from './client.ts'
import { OUROBOROS_EXTENSION_ID } from './extension-id.ts'
import type {
  CreateOuroborosRunInput,
  ListOuroborosRunsInput,
  OuroborosConfig,
  OuroborosProvider,
  OuroborosRun,
  OuroborosRunId,
  OuroborosRunReport,
  OuroborosRunSummary,
  OuroborosTaskRef,
} from './contract.ts'
import { OuroborosProviderError } from './contract.ts'
import { isRecord } from './parse.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    readonly loom: LoomExtensionRegistrar
  }
}

/**
 * Provider configuration accepted by the Workloom profile.
 *
 * The alias exists so the bundle patch and the Loom definition share one name.
 */
export type OuroborosProfileConfig = OuroborosConfig

const extensionId = brandString<LoomExtensionId>(OUROBOROS_EXTENSION_ID)

const invalidInput = (message: string): OuroborosProviderError => new OuroborosProviderError('invalid_input', message)

/**
 * Validate one create-run request; every rejection carries the invalid_input code.
 *
 * This is the single input boundary: the client trusts the typed result instead
 * of validating a second time, so a caller sees one consistent failure shape.
 *
 * @param input - the decoded JSON payload sent through `loom/callExtension`.
 * @returns the validated request.
 * @throws OuroborosProviderError with `invalid_input` for any rejected field.
 */
export const parseOuroborosCreateInput = (input: unknown): CreateOuroborosRunInput => {
  if (!isRecord(input)) throw invalidInput('create input is invalid')
  if (Object.keys(input).some(key => key !== 'caseName' && key !== 'variables')) throw invalidInput('create input has unknown fields')
  if (typeof input.caseName !== 'string' || input.caseName.length === 0 || input.caseName.length > 200) throw invalidInput('caseName is invalid')
  if (input.variables !== undefined) throw invalidInput('variables are not supported by Ouroboros runs')
  return { caseName: input.caseName }
}

const parseGetInput = (input: unknown): { readonly runId: OuroborosRunId } => {
  if (!isRecord(input) || typeof input.runId !== 'string' || input.runId.length === 0) throw invalidInput('get input is invalid')
  return { runId: brandString<OuroborosRunId>(input.runId) }
}

/**
 * Validate one history request; the limit bounds the rendered list, not the fetch.
 *
 * @param input - the decoded JSON payload sent through `loom/callExtension`.
 * @returns the validated request, defaulting to the twenty most recent runs.
 * @throws OuroborosProviderError with `invalid_input` for an unusable limit.
 */
const parseListInput = (input: unknown): ListOuroborosRunsInput => {
  if (!isRecord(input)) throw invalidInput('list input is invalid')
  if (Object.keys(input).some(key => key !== 'limit' && key !== 'onlyTask')) throw invalidInput('list input has unknown fields')
  if (input.onlyTask !== undefined && typeof input.onlyTask !== 'boolean') throw invalidInput('onlyTask is invalid')
  const onlyTask = input.onlyTask === true ? { onlyTask: true } : {}
  if (input.limit === undefined) return { limit: 20, ...onlyTask }
  if (typeof input.limit !== 'number' || !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 50) {
    throw invalidInput('limit is invalid')
  }
  return { limit: input.limit, ...onlyTask }
}

/**
 * Run ids each Session launched, so history stays scoped to its own Session.
 *
 * The tracking lives beside one activation: it is the extension's own record of
 * what it started, never a value the caller can supply.
 */
interface SessionRuns {
  remember(sessionId: string, runId: string): void
  owns(sessionId: string, runId: string): boolean
}

/**
 * Create an empty Session→run ledger.
 *
 * @returns the ledger one activation keeps for its lifetime.
 */
const createSessionRuns = (): SessionRuns => {
  const runs = new Map<string, Set<string>>()
  return {
    remember(sessionId, runId) {
      const owned = runs.get(sessionId) ?? new Set<string>()
      owned.add(runId)
      runs.set(sessionId, owned)
    },
    owns(sessionId, runId) {
      return runs.get(sessionId)?.has(runId) ?? false
    },
  }
}

const createApi = (provider: OuroborosProvider, runs: SessionRuns): ControlledApiDefinition<CreateOuroborosRunInput, OuroborosRun> => ({
  method: 'ouroboros.create-run',
  parse: parseOuroborosCreateInput,
  async handle(input, caller) {
    const run = await provider.createRun({ ...input, externalRef: scopeOf(caller.taskId) })
    runs.remember(caller.sessionId, run.runId)
    return run
  },
})

const getApi = (provider: OuroborosProvider): ControlledApiDefinition<{ readonly runId: OuroborosRunId }, OuroborosRun> => ({
  method: 'ouroboros.get-run',
  parse: parseGetInput,
  handle: input => provider.getRun(input.runId),
})

/** The owning reference every run of one Loom Task is stamped with. */
const scopeOf = (taskId: string): string => `loom:${taskId}`

/**
 * Whether the Session may see one run.
 *
 * A run stamped with this Task's reference belongs to the Task wherever it was
 * started. A run the extension started stays visible while its ledger entry
 * lives. An unclaimed run is visible when the same Ouroboros user started it,
 * because the CLI and REST paths cannot stamp a reference.
 *
 * @param runs - the ledger of extension-started runs.
 * @param identity - the configured Ouroboros user.
 * @param caller - the calling Session and the Task it is bound to.
 * @param summary - the candidate run.
 * @returns true when the tab may show the run.
 */
const visibleTo = (
  runs: SessionRuns,
  identity: string,
  caller: { readonly sessionId: string; readonly taskId: string },
  summary: OuroborosRunSummary,
): boolean =>
  summary.externalRef === scopeOf(caller.taskId)
  || runs.owns(caller.sessionId, summary.runId)
  || (summary.externalRef === undefined && summary.triggeredBy === identity)

const listApi = (
  provider: OuroborosProvider,
  runs: SessionRuns,
  identity: string,
): ControlledApiDefinition<ListOuroborosRunsInput, readonly OuroborosRunSummary[]> => ({
  method: 'ouroboros.list-runs',
  parse: parseListInput,
  async handle(input, caller) {
    const limit = input.limit ?? 20
    const [attributed, recent] = await Promise.all([
      provider.listRuns(limit, scopeOf(caller.taskId)),
      provider.listRuns(limit),
    ])
    const visible = new Map<string, OuroborosRunSummary>()
    for (const run of [...attributed, ...recent]) {
      if (visible.size >= limit) break
      const own = runs.owns(caller.sessionId, run.runId) || run.externalRef === scopeOf(caller.taskId)
      if (input.onlyTask === true ? own : visibleTo(runs, identity, caller, run)) visible.set(run.runId, run)
    }
    return [...visible.values()]
  },
})

const reportApi = (
  provider: OuroborosProvider,
  runs: SessionRuns,
  identity: string,
): ControlledApiDefinition<{ readonly runId: OuroborosRunId }, OuroborosRunReport> => ({
  method: 'ouroboros.get-report',
  parse: parseGetInput,
  async handle(input, caller) {
    if (!runs.owns(caller.sessionId, input.runId)) {
      // Both lists answer in one round trip each, so asking them together keeps the
      // panel from paying their latency one after another; the checks stay ordered.
      const [attributed, recent] = await Promise.all([
        provider.listRuns(50, scopeOf(caller.taskId)),
        provider.listRuns(50),
      ])
      const visible = attributed.some(run => run.runId === input.runId)
        || recent.some(run => run.runId === input.runId && visibleTo(runs, identity, caller, run))
      if (!visible) throw new OuroborosProviderError('run_not_found', 'Ouroboros run is not part of this session')
    }
    return provider.getRunReport(input.runId)
  },
})

const taskRefApi = (): ControlledApiDefinition<Record<string, never>, OuroborosTaskRef> => ({
  method: 'ouroboros.task-ref',
  parse: (): Record<string, never> => ({}),
  handle: (_input, caller) => ({ ref: scopeOf(caller.taskId) }),
})

/**
 * Build the public Loom extension definition for one validated profile configuration.
 *
 * Registration is where Loom validates and stores the profile configuration; the
 * activation below therefore receives a config no caller can override per call.
 *
 * @param profileConfig - the profile-owned connection configuration.
 * @param createProvider - builds the adapter; tests substitute a fake provider.
 * @returns the definition Loom registers and later activates.
 */
export const createOuroborosExtension = (
  profileConfig: OuroborosProfileConfig,
  createProvider: (config: OuroborosProfileConfig) => OuroborosProvider = createOuroborosClient,
): LoomExtensionDefinition<OuroborosProfileConfig> => ({
  id: extensionId,
  defaultEnabled: true,
  profileConfig: validateOuroborosConfig(profileConfig),
  validateProfileConfig: validateOuroborosConfig,
  activate(context: LoomExtensionContext<OuroborosProfileConfig>) {
    const provider = createProvider(context.config)
    const runs = createSessionRuns()
    const createDefinition = createApi(provider, runs)
    const getDefinition = getApi(provider)
    const listDefinition = listApi(provider, runs, context.config.username)
    const reportDefinition = reportApi(provider, runs, context.config.username)
    const refDefinition = taskRefApi()
    const createDisposer = context.registerControlledApi(createDefinition)
    const getDisposer = context.registerControlledApi(getDefinition)
    const listDisposer = context.registerControlledApi(listDefinition)
    const reportDisposer = context.registerControlledApi(reportDefinition)
    const refDisposer = context.registerControlledApi(refDefinition)
    const capabilities: readonly ExtensionCapability[] = [
      { kind: 'api', extensionId, method: createDefinition.method },
      { kind: 'api', extensionId, method: getDefinition.method },
      { kind: 'api', extensionId, method: listDefinition.method },
      { kind: 'api', extensionId, method: reportDefinition.method },
      { kind: 'api', extensionId, method: refDefinition.method },
    ]
    const capabilityDisposers = capabilities.map(entry => context.registerCapability(entry))
    return {
      dispose: () => {
        refDisposer()
        reportDisposer()
        listDisposer()
        getDisposer()
        createDisposer()
        for (const dispose of capabilityDisposers.reverse()) dispose()
      },
    }
  },
})

/**
 * Register the Ouroboros extension on the public Loom Service.
 *
 * `ctx.inject` waits for the Loom service, and `ctx.effect` ties the registration
 * disposer to this plugin's lifetime so unloading the plugin unregisters it.
 *
 * @param ctx - the Cordis context of the bundle that loaded this plugin.
 * @param config - the profile configuration from the bundle patch.
 */
export function apply(ctx: Context, config: OuroborosProfileConfig): void {
  const definition = createOuroborosExtension(config)
  ctx.inject(['loom'], (loomContext: Context) => {
    const dispose = loomContext.loom.registerExtension(definition)
    ctx.effect(() => dispose, 'ouroboros: extension registration')
  })
}

export const inject = ['loom']
