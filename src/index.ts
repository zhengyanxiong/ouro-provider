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
import type { CreateOuroborosRunInput, OuroborosConfig, OuroborosProvider, OuroborosRun, OuroborosRunId } from './contract.ts'
import { OuroborosProviderError } from './contract.ts'
import { isRecord } from './parse.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    readonly loom: LoomExtensionRegistrar
  }
}

/** Provider configuration accepted by the Workloom profile. */
export type OuroborosProfileConfig = OuroborosConfig

const extensionId = brandString<LoomExtensionId>('ouroboros')

const invalidInput = (message: string): OuroborosProviderError => new OuroborosProviderError('invalid_input', message)

/** Validate one create-run request; every rejection carries the invalid_input code. */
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

const createApi = (provider: OuroborosProvider): ControlledApiDefinition<CreateOuroborosRunInput, OuroborosRun> => ({
  method: 'ouroboros.create-run',
  parse: parseOuroborosCreateInput,
  handle: input => provider.createRun(input),
})

const getApi = (provider: OuroborosProvider): ControlledApiDefinition<{ readonly runId: OuroborosRunId }, OuroborosRun> => ({
  method: 'ouroboros.get-run',
  parse: parseGetInput,
  handle: input => provider.getRun(input.runId),
})

/** Build the public Loom extension definition for one validated profile configuration. */
export const createOuroborosExtension = (
  profileConfig: OuroborosProfileConfig,
): LoomExtensionDefinition<OuroborosProfileConfig> => ({
  id: extensionId,
  defaultEnabled: false,
  profileConfig: validateOuroborosConfig(profileConfig),
  validateProfileConfig: validateOuroborosConfig,
  activate(context: LoomExtensionContext<OuroborosProfileConfig>) {
    const provider = createOuroborosClient(context.config)
    const createDefinition = createApi(provider)
    const getDefinition = getApi(provider)
    const createDisposer = context.registerControlledApi(createDefinition)
    const getDisposer = context.registerControlledApi(getDefinition)
    const capabilities: readonly ExtensionCapability[] = [
      { kind: 'api', extensionId, method: createDefinition.method },
      { kind: 'api', extensionId, method: getDefinition.method },
    ]
    const capabilityDisposers = capabilities.map(entry => context.registerCapability(entry))
    return { dispose: () => { getDisposer(); createDisposer(); for (const dispose of capabilityDisposers.reverse()) dispose() } }
  },
})

/** Register the Ouroboros extension on the public Loom Service. */
export function apply(ctx: Context, config: OuroborosProfileConfig): void {
  const definition = createOuroborosExtension(config)
  ctx.inject(['loom'], (loomContext: Context) => {
    const dispose = loomContext.loom.registerExtension(definition)
    ctx.effect(() => dispose, 'ouroboros: extension registration')
  })
}

export const inject = ['loom']
