/**
 * Client half of the Ouroboros provider: one conversation tab that reads the
 * execution history and the selected report through the Loom Remote namespace.
 */
import { createElement } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { NS, en, zh } from './locales.ts'
import { OuroborosView } from './view.ts'
import './dsh.ts'

/** The slot props this view consumes from the conversation slot. */
interface ConversationViewProps {
  readonly sessionId: string
}

export const inject = ['slots', 'locale', 'remote']

/**
 * Register the locale dictionary and the Ouroboros conversation tab.
 *
 * The tab is mounted only while the Loom Remote namespace is present, so a
 * profile without Workloom keeps working instead of failing at startup.
 *
 * @param ctx - the client context provided by the Web plugin loader.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'ouroboros: dictionary')
  const t = ctx.locale.bind(NS)
  ctx.inject(['slots', 'remote.loom'], ui => {
    // Created once per mount: a fresh handler per render would resubscribe the
    // view on every state update.
    const subscribeCalled = (handler: (sessionId: string, extensionId: string, method: string) => void): (() => void) =>
      ctx.remote.$on('loom/extension-called', handler)
    ui.slots.inject('conversation.view', () => ui.slots.register<ConversationViewProps>({
      name: 'conversation.view',
      id: 'ouroboros-test',
      order: 20,
      label: () => t('view.tab'),
    }, (props: ConversationViewProps) => createElement(OuroborosView, {
      sessionId: props.sessionId,
      remote: ui.remote.loom,
      subscribeCalled,
      t,
    })))
  })
}
