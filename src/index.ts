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
  hasRuns(sessionId: string): boolean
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
    hasRuns: sessionId => runs.has(sessionId),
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

type Caller = { readonly sessionId: string; readonly taskId: string }
type Attribution = Pick<OuroborosRunSummary, 'runId' | 'externalRef' | 'triggeredBy'>
const scopeOf = (taskId: string): string => `loom:${taskId}`

/** A persisted reference wins over session memory and same-account history. */
const visibleTo = (runs: SessionRuns, identity: string, caller: Caller, run: Attribution, onlyTask = false): boolean =>
  run.externalRef !== undefined ? run.externalRef === scopeOf(caller.taskId)
    : runs.owns(caller.sessionId, run.runId) || (!onlyTask && run.triggeredBy === identity)

function requireVisible(id: OuroborosRunId, run: Attribution, runs: SessionRuns, identity: string, caller: Caller): void {
  if (run.runId !== id || !visibleTo(runs, identity, caller, run)) {
    throw new OuroborosProviderError('run_not_found', 'Ouroboros run was not found')
  }
}

const getApi = (provider: OuroborosProvider, runs: SessionRuns, identity: string): ControlledApiDefinition<{ readonly runId: OuroborosRunId }, OuroborosRun> => ({
  method: 'ouroboros.get-run',
  parse: parseGetInput,
  async handle({ runId }, caller) {
    const run = await provider.getRun(runId)
    requireVisible(runId, run, runs, identity, caller)
    const { externalRef: _ref, triggeredBy: _user, ...result } = run
    return result
  },
})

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
      input.onlyTask && !runs.hasRuns(caller.sessionId) ? [] : provider.listRuns(limit),
    ])
    const visible = new Map<string, OuroborosRunSummary>()
    for (const run of [...attributed, ...recent]) {
      if (visibleTo(runs, identity, caller, run, input.onlyTask)) visible.set(run.runId, run)
    }
    const time = (run: OuroborosRunSummary): number => {
      const value = Date.parse(run.startedAt)
      return Number.isFinite(value) ? value : -Infinity
    }
    return [...visible.values()].sort((a, b) => time(b) - time(a) || 0).slice(0, limit)
  },
})

const reportApi = (
  provider: OuroborosProvider, runs: SessionRuns, identity: string,
): ControlledApiDefinition<{ readonly runId: OuroborosRunId }, OuroborosRunReport> => ({
  method: 'ouroboros.get-report',
  parse: parseGetInput,
  async handle({ runId }, caller) {
    const report = await provider.getRunReport(runId)
    requireVisible(runId, report.summary, runs, identity, caller)
    return report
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
    const getDefinition = getApi(provider, runs, context.config.username)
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
