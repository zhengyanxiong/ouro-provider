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
import type { CreateOuroborosRunInput, OuroborosConfig, OuroborosRun, OuroborosRunId } from './contract.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    readonly loom: LoomExtensionRegistrar
  }
}

/** Provider configuration accepted by the Workloom profile. */
export type OuroborosProfileConfig = OuroborosConfig

const extensionId = brandString<LoomExtensionId>('ouroboros')
const capability = <T extends ExtensionCapability>(value: T): T => value

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

export const parseOuroborosCreateInput = (input: unknown): CreateOuroborosRunInput => {
  if (!isRecord(input) || typeof input.caseName !== 'string' || Object.keys(input).some(key => key !== 'caseName' && key !== 'variables')) throw new Error('create input is invalid')
  if (input.variables !== undefined && !isRecord(input.variables)) throw new Error('create input is invalid')
  const variables = input.variables
  if (variables !== undefined && Object.values(variables).some(value => typeof value !== 'string')) throw new Error('create input is invalid')
  const stringVariables: Record<string, string> | undefined = variables === undefined
    ? undefined
    : Object.fromEntries(Object.entries(variables).map(([key, value]) => [key, String(value)]))
  return { caseName: input.caseName, ...(stringVariables === undefined ? {} : { variables: stringVariables }) }
}

const parseGetInput = (input: unknown): { readonly runId: OuroborosRunId } => {
  if (!isRecord(input) || typeof input.runId !== 'string') throw new Error('get input is invalid')
  return { runId: brandString<OuroborosRunId>(input.runId) }
}

const createApi: ControlledApiDefinition<CreateOuroborosRunInput, OuroborosRun> = {
  method: 'ouroboros.create-run',
  parse: parseOuroborosCreateInput,
  handle: input => { throw new Error(`Provider not bound: ${input.caseName}`) },
}

const getApi: ControlledApiDefinition<{ readonly runId: OuroborosRunId }, OuroborosRun> = {
  method: 'ouroboros.get-run',
  parse: parseGetInput,
  handle: input => { throw new Error(`Provider not bound: ${input.runId}`) },
}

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
    const createDisposer = context.registerControlledApi({ ...createApi, handle: input => provider.createRun(input) })
    const getDisposer = context.registerControlledApi({ ...getApi, handle: input => provider.getRun(input.runId) })
    const capabilities = [
      context.registerCapability(capability({ kind: 'api', extensionId, method: 'ouroboros.create-run' })),
      context.registerCapability(capability({ kind: 'api', extensionId, method: 'ouroboros.get-run' })),
    ]
    return { dispose: () => { getDisposer(); createDisposer(); for (const dispose of capabilities.reverse()) dispose() } }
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
