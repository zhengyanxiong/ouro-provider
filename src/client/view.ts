/**
 * The Ouroboros tab rendered inside the conversation view list.
 *
 * Every request stays in Loom: the view reads the execution history through the
 * extension and renders the report the extension returned, so the provider stays
 * the only owner of Ouroboros data. Typography follows the host: the base size
 * comes from the user's content font setting and every other size is an `em`
 * step, so a changed font size reflows this view with the rest of the UI.
 */
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactElement } from 'react'
import type { OuroborosRunReport, OuroborosRunStatus, OuroborosRunStep, OuroborosRunSummary } from '../contract.ts'
import { OUROBOROS_EXTENSION_ID } from '../extension-id.ts'
import { createBridge } from './dsh.ts'
import type { ExtensionAvailability, LoomRemoteFace } from './dsh.ts'
import { statusKey } from './locales.ts'
import type { OuroborosTranslate } from './locales.ts'

/** Props the view receives from its conversation slot. */
export interface OuroborosViewProps {
  readonly sessionId: string
  readonly remote: LoomRemoteFace
  /** Subscribe to Loom's extension-call events; returns the disposer. */
  readonly subscribeCalled: (
    handler: (sessionId: string, extensionId: string, method: string) => void,
  ) => () => void
  readonly t: OuroborosTranslate
}

/** User-configured content font size, applied by the host on document.body. */
const BASE_FONT = 'var(--dsh-content-font-size, 14px)'
/** User-configured code font list; request payloads render in it. */
const MONO_FONT = 'var(--dsh-font-family-code, ui-monospace, monospace)'
const TEXT = {
  nano: '0.72em',
  micro: '0.78em',
  small: '0.85em',
  body: '1em',
  title: '1.15em',
  heading: '1.3em',
} as const

const surface: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  height: '100%',
  minHeight: 0,
  color: 'var(--dsw-alias-label-primary)',
  fontSize: BASE_FONT,
  lineHeight: 1.5,
}

const toolbar: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '0.55em',
  padding: '0.7em 1em',
  borderBottom: '1px solid var(--dsw-alias-border-l1)',
}

const heading: CSSProperties = { display: 'flex', alignItems: 'center', gap: '0.55em', marginRight: 'auto' }

const badge: CSSProperties = {
  padding: '0.1em 0.45em',
  borderRadius: 4,
  border: '1px solid var(--dsw-alias-border-l1)',
  color: 'var(--dsw-alias-label-secondary)',
  fontSize: TEXT.micro,
}

const input: CSSProperties = {
  width: '16em',
  padding: '0.3em 0.55em',
  borderRadius: 6,
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
}

const button: CSSProperties = {
  padding: '0.3em 0.7em',
  borderRadius: 6,
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  cursor: 'pointer',
}

const body: CSSProperties = { display: 'flex', flex: 1, minHeight: 0 }
const listColumn: CSSProperties = {
  width: '19em',
  flex: 'none',
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
  borderRight: '1px solid var(--dsw-alias-border-l1)',
}
const listHeader: CSSProperties = {
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  padding: '0.85em 1em 0.55em',
}
const listBody: CSSProperties = { overflowY: 'auto', padding: '0 0.55em 0.55em' }
const reportColumn: CSSProperties = { flex: 1, minWidth: 0, overflowY: 'auto', padding: '1em 1.25em' }
const muted: CSSProperties = { color: 'var(--dsw-alias-label-secondary)' }
const hairline = '1px solid var(--dsw-alias-border-l1)'

const STATE_COLORS: Readonly<Record<OuroborosRunStatus, string>> = {
  queued: 'var(--dsw-alias-state-idle-primary)',
  running: 'var(--dsw-alias-state-warn-primary)',
  passed: 'var(--dsw-alias-state-success-primary)',
  failed: 'var(--dsw-alias-state-error-primary)',
  unknown: 'var(--dsw-alias-state-warn-primary)',
  not_run: 'var(--dsw-alias-state-idle-primary)',
}

/**
 * Tint a state color for a row or badge background.
 *
 * @param color - one `--dsw-alias-state-*` expression.
 * @returns a translucent background derived from the same token.
 */
function tint(color: string): string {
  return `color-mix(in srgb, ${color} 12%, transparent)`
}

/**
 * Render one status label in its state color.
 *
 * @param status - the status a step or assertion reports.
 * @param t - the bound translate function.
 * @returns the inline label.
 */
function statusLabel(status: OuroborosRunStatus, t: OuroborosTranslate): ReactElement {
  return createElement('span', { style: { color: STATE_COLORS[status], fontWeight: 500 } }, t(statusKey(status)))
}

/**
 * Render the bordered status pill a run carries in the list and the report head.
 *
 * @param status - the run status.
 * @param t - the bound translate function.
 * @returns the pill element.
 */
function statusPill(status: OuroborosRunStatus, t: OuroborosTranslate): ReactElement {
  const color = STATE_COLORS[status]
  return createElement('span', {
    style: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '0.35em',
      flex: 'none',
      padding: '0.05em 0.45em',
      borderRadius: 5,
      border: `1px solid color-mix(in srgb, ${color} 40%, transparent)`,
      background: tint(color),
      color,
      fontSize: TEXT.micro,
      fontWeight: 500,
      whiteSpace: 'nowrap',
    },
  },
  createElement('span', { style: { width: '0.35em', height: '0.35em', borderRadius: '50%', background: 'currentColor' } }),
  t(statusKey(status)))
}

/**
 * Substitute `{name}` placeholders in one locale template.
 *
 * @param template - the locale text carrying the placeholders.
 * @param values - the values to substitute.
 * @returns the filled text.
 */
function fill(template: string, values: Readonly<Record<string, number | string>>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match))
}

/**
 * Render the status dot a run list entry leads with.
 *
 * @param status - the run status.
 * @returns the dot element.
 */
function statusDot(status: OuroborosRunStatus): ReactElement {
  return createElement('span', {
    style: { width: '0.5em', height: '0.5em', flex: 'none', borderRadius: '50%', background: STATE_COLORS[status] },
  })
}

/**
 * Render a message line.
 *
 * @param text - the message to show.
 * @param isError - whether the message reports a failure.
 * @returns the message element.
 */
function message(text: string, isError = false): ReactElement {
  return createElement('p', {
    style: isError
      ? { color: 'var(--dsw-alias-state-error-primary)', margin: '0.6em 1em', fontSize: TEXT.small }
      : { ...muted, marginTop: '1.2em', fontSize: TEXT.small },
  }, text)
}

/**
 * Render a centered state panel with an icon, a title, an explanation and an
 * optional monospaced detail block.
 *
 * @param kind - the state the panel reports.
 * @param title - the panel heading.
 * @param bodyText - the explanation under the heading.
 * @param detail - the monospaced detail lines, when the state carries any.
 * @returns the panel element.
 */
function statePanel(
  kind: 'waiting' | 'warning' | 'error' | 'empty',
  title: string,
  bodyText: string,
  detail?: string,
): ReactElement {
  const color = kind === 'error'
    ? 'var(--dsw-alias-state-error-primary)'
    : kind === 'warning'
      ? 'var(--dsw-alias-state-warn-primary)'
      : 'var(--dsw-alias-label-secondary)'
  const symbol = kind === 'error' ? '×' : kind === 'warning' ? '!' : '⋯'
  return createElement('div', {
    style: {
      padding: '1.8em 1.4em',
      border: hairline,
      borderRadius: 10,
      background: 'var(--dsw-alias-bg-layer-2)',
      textAlign: 'center',
      marginTop: '1.2em',
    },
  },
  createElement('div', {
    style: {
      width: '2.2em',
      height: '2.2em',
      margin: '0 auto 0.7em',
      borderRadius: '50%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      color,
      background: tint(color),
      fontSize: TEXT.title,
    },
  }, symbol),
  createElement('h4', { style: { margin: '0 0 0.35em', fontSize: TEXT.body, fontWeight: 500 } }, title),
  createElement('p', { style: { ...muted, margin: 0, fontSize: TEXT.small } }, bodyText),
  detail === undefined ? null : createElement('pre', {
    style: {
      margin: '0.9em 0 0',
      padding: '0.7em 0.85em',
      borderRadius: 8,
      background: 'var(--dsw-alias-bg-base)',
      color: 'var(--dsw-alias-label-secondary)',
      fontFamily: MONO_FONT,
      fontSize: TEXT.nano,
      textAlign: 'left',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-all',
    },
  }, detail))
}

/**
 * Render the centered panel that replaces the two columns when there is nothing
 * to show yet, matching the prototype's empty and loading presentation.
 *
 * @param icon - the glyph in the dashed tile.
 * @param title - the panel heading.
 * @param bodyText - the explanation under the heading.
 * @returns the panel element.
 */
function centeredPanel(icon: string, title: string, bodyText: string): ReactElement {
  return createElement('div', { style: { flex: 1, display: 'grid', placeItems: 'center', padding: '2em' } },
    createElement('div', { style: { maxWidth: '26em', textAlign: 'center' } },
      createElement('div', {
        style: {
          width: '3.2em',
          height: '3.2em',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          margin: '0 auto 0.9em',
          border: '1px dashed var(--dsw-alias-border-l2)',
          borderRadius: 12,
          color: 'var(--dsw-alias-label-secondary)',
          fontSize: TEXT.heading,
        },
      }, icon),
      createElement('h3', { style: { margin: 0, fontSize: TEXT.body, fontWeight: 500 } }, title),
      bodyText.length === 0 ? null : createElement('p', {
        style: { ...muted, margin: '0.55em 0 0', fontSize: TEXT.small, lineHeight: 1.8 },
      }, bodyText)))
}

/**
 * Render one labeled statistic of the report summary.
 *
 * @param label - the statistic label.
 * @param value - the rendered value.
 * @param tone - the state color the value carries, when it reports one.
 * @returns the statistic cell.
 */
function statistic(label: string, value: ReactElement | string, tone?: string): ReactElement {
  return createElement(
    'div',
    { style: { flex: 1, minWidth: 0, padding: '0.7em 0.85em', borderRight: hairline } },
    createElement('span', { style: { color: tone ?? 'var(--dsw-alias-label-primary)', display: 'block', fontSize: TEXT.title } }, value),
    createElement('span', { style: { ...muted, display: 'block', fontSize: TEXT.micro } }, label),
  )
}

/**
 * Pretty-print a JSON body, leaving anything unparsable exactly as received.
 *
 * @param text - the body the run recorded.
 * @returns the indented JSON, or the original text.
 */
export function prettyJson(text: string): string {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return text
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2)
  } catch {
    return text
  }
}

/**
 * Render one step's response body with a copy control.
 *
 * The body is copied as recorded rather than as displayed: an indented copy is
 * convenient to read and inconvenient to paste into a request.
 *
 * @param props - the recorded body, the request id it belongs to, and the translator.
 * @returns the collapsible response block.
 */
function ResponsePreview(props: {
  readonly text: string
  readonly requestId: string | undefined
  readonly t: OuroborosTranslate
}): ReactElement {
  const { text, requestId, t } = props
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  useEffect(() => {
    if (state === 'idle') return undefined
    const timer = setTimeout(() => setState('idle'), 1600)
    return () => clearTimeout(timer)
  }, [state])
  const copy = (): void => {
    void navigator.clipboard.writeText(text).then(
      () => setState('done'),
      () => setState('failed'),
    )
  }
  return createElement('details', {
    style: { padding: '0.4em 0.85em', borderTop: hairline },
  },
  createElement('summary', {
    style: { ...muted, cursor: 'pointer', fontSize: TEXT.micro, display: 'flex', alignItems: 'center', gap: '0.5em' },
  },
  createElement('span', { style: { flex: 1, minWidth: 0 } },
    requestId === undefined ? t('view.responsePreview') : `${t('view.responsePreview')} · ${requestId}`),
  createElement('button', {
    type: 'button',
    onClick: (event: { preventDefault: () => void; stopPropagation: () => void }) => {
      event.preventDefault()
      event.stopPropagation()
      copy()
    },
    style: { ...badge, cursor: 'pointer', font: 'inherit', fontSize: TEXT.nano },
  }, state === 'done' ? t('view.copied') : state === 'failed' ? t('view.copyFailed') : t('view.copy'))),
  createElement('pre', {
    style: {
      margin: '0.4em 0 0',
      maxHeight: '16em',
      overflow: 'auto',
      fontFamily: MONO_FONT,
      fontSize: TEXT.micro,
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-all',
    },
  }, prettyJson(text)))
}

/**
 * Render one executed step with its assertions and response preview.
 *
 * @param step - the step to render.
 * @param t - the bound translate function.
 * @returns the step block.
 */
function stepBlock(step: OuroborosRunStep, t: OuroborosTranslate): ReactElement {
  const failure = 'var(--dsw-alias-state-error-primary)'
  const failed = step.status === 'failed'
  return createElement('article', {
    key: `${step.index}-${step.name}`,
    style: { border: hairline, borderRadius: 8, marginBottom: '0.7em', overflow: 'hidden' },
  },
  createElement('header', {
    style: { display: 'flex', alignItems: 'center', gap: '0.55em', padding: '0.55em 0.85em', background: 'var(--dsw-alias-bg-layer-2)' },
  },
  createElement('span', {
    style: {
      ...muted,
      width: '1.4em',
      fontSize: TEXT.small,
      ...(failed ? { color: failure, background: tint(failure), borderRadius: 4 } : {}),
    },
  }, String(step.index + 1)),
  createElement('span', { style: { flex: 1, minWidth: 0 } }, step.name),
  step.method.length === 0 ? null : createElement('span', { style: { ...badge, textTransform: 'uppercase' } }, step.method),
  step.statusCode === undefined ? null : createElement('span', {
    style: { ...muted, fontSize: TEXT.micro, ...(failed ? { color: failure } : {}) },
  }, String(step.statusCode)),
  statusLabel(step.status, t),
  step.durationMs === undefined ? null : createElement('span', { style: { ...muted, fontSize: TEXT.micro } }, `${step.durationMs} ms`)),
  step.path.length === 0 ? null : createElement('div', {
    style: { display: 'flex', justifyContent: 'space-between', gap: '0.7em', padding: '0.4em 0.85em', borderTop: hairline },
  },
  createElement('span', { style: { ...muted, fontFamily: MONO_FONT, fontSize: TEXT.small } }, step.path),
  step.requestId === undefined ? null : createElement('span', { style: { ...muted, fontSize: TEXT.nano } }, step.requestId)),
  step.assertions.map(assertion => {
    const assertionFailed = assertion.status === 'failed'
    return createElement('div', {
      key: assertion.expression,
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: '0.55em',
        padding: '0.35em 0.85em',
        borderTop: hairline,
        ...(assertionFailed ? { background: tint(failure) } : {}),
      },
    },
    createElement('span', {
      style: { flex: 'none', color: assertionFailed ? failure : 'var(--dsw-alias-state-success-primary)', fontSize: TEXT.small },
    }, assertionFailed ? '×' : '✓'),
    createElement('span', { style: { flex: 1, minWidth: 0, fontFamily: MONO_FONT, fontSize: TEXT.small } }, assertion.expression),
    createElement('span', { style: { color: STATE_COLORS[assertion.status], fontSize: TEXT.small } }, t(statusKey(assertion.status))),
    assertion.actual === undefined ? null : createElement('span', {
      style: {
        ...muted,
        minWidth: '3.5em',
        textAlign: 'right',
        fontSize: TEXT.nano,
        ...(assertionFailed ? { color: failure, fontWeight: 500 } : {}),
      },
    }, assertion.actual))
  }),
  step.error === undefined ? null : createElement('div', {
    style: { padding: '0.4em 0.85em', borderTop: hairline, color: failure, fontSize: TEXT.small },
  }, step.error),
  step.responsePreview === undefined ? null
    : createElement(ResponsePreview, { text: step.responsePreview, requestId: step.requestId, t }))
}

/**
 * Render the two-line list metadata for one run, which depends on its state.
 *
 * @param run - the run summary.
 * @param t - the bound translate function.
 * @returns the metadata text.
 */
function runMeta(run: OuroborosRunSummary, t: OuroborosTranslate): string {
  if (run.status === 'passed' || run.status === 'failed') {
    return `${run.total} ${t('view.cases')} · ${run.assertionPassed}/${run.assertionTotal} ${t('view.assertions')} · ${run.envName}`
  }
  if (run.status === 'running' || run.status === 'queued') return t('view.meta.awaiting')
  if (run.status === 'unknown') return t('view.meta.reconcile')
  return t('view.meta.notRun')
}

/**
 * Render the completed report: summary strip, business steps and cleanup.
 *
 * @param report - the decoded report.
 * @param t - the bound translate function.
 * @returns the report body.
 */
function completedReport(report: OuroborosRunReport, t: OuroborosTranslate): ReactElement {
  const { summary } = report
  const steps = report.cases.reduce((total, entry) => total + entry.steps.length, 0)
  const success = 'var(--dsw-alias-state-success-primary)'
  const failure = 'var(--dsw-alias-state-error-primary)'
  return createElement('div', null,
    createElement('div', { style: { display: 'flex', marginTop: '0.85em', marginBottom: '1.15em', border: hairline, borderRadius: 8 } },
      statistic(t('view.steps'), String(steps)),
      statistic(t('view.assertions'), `${summary.assertionPassed}/${summary.assertionTotal}`,
        summary.status === 'failed' ? failure : success),
      statistic(t('view.cleanup'), summary.cleanupFailed === 0 ? t('status.passed') : `${summary.cleanupFailed} ${t('view.cleanupFailed')}`,
        summary.cleanupFailed === 0 ? success : failure),
      statistic(t('view.duration'), summary.durationMs === undefined ? '—' : `${summary.durationMs} ms`)),
    report.cases.map(entry => {
      const cleanupAssertions = entry.cleanup.flatMap(step => step.assertions)
      const cleanupPassed = cleanupAssertions.filter(assertion => assertion.status === 'passed').length
      return createElement('section', { key: entry.caseId, style: { marginBottom: '1.3em' } },
        createElement('div', { style: { display: 'flex', alignItems: 'baseline', gap: '0.55em', margin: '0 0 0.55em' } },
          createElement('h4', { style: { margin: 0, fontSize: TEXT.body, fontWeight: 500 } }, t('view.steps')),
          createElement('span', { style: { ...muted, fontSize: TEXT.micro } },
            fill(t('view.stepsCount'), { count: entry.steps.length, passed: entry.assertionPassed, total: entry.assertionTotal }))),
        entry.steps.map(step => stepBlock(step, t)),
        entry.cleanup.length === 0
          ? createElement('div', {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: '0.5em',
              padding: '0.55em 0.85em',
              border: '1px solid var(--dsw-alias-border-l1)',
              borderRadius: 8,
              color: success,
              fontSize: TEXT.small,
            },
          }, '✓', t('view.noCleanup'))
          : createElement('div', null,
            createElement('div', { style: { display: 'flex', alignItems: 'baseline', gap: '0.55em', margin: '0.85em 0 0.55em' } },
              createElement('h4', { style: { margin: 0, fontSize: TEXT.body, fontWeight: 500 } }, t('view.cleanup')),
              createElement('span', { style: { ...muted, fontSize: TEXT.micro } },
                fill(t('view.cleanupCount'), { count: entry.cleanup.length, passed: cleanupPassed, total: cleanupAssertions.length }))),
            entry.cleanup.map(step => stepBlock(step, t))),
        entry.error === undefined ? null : message(entry.error, true))
    }))
}

/**
 * Render the run picker and the selected report.
 *
 * @param props - the Session, the Loom Remote namespace and the translator.
 * @returns the tab body.
 */
export function OuroborosView(props: OuroborosViewProps): ReactElement {
  const { remote, sessionId, t, subscribeCalled } = props
  // The slot re-renders this entry with fresh props, and a Remote namespace read
  // is not guaranteed to hand back the same object. Keying the bridge on the
  // Session alone keeps one boundary per conversation tab: a new bridge per
  // render would re-resolve the Task and re-call the extension on every pass.
  const remoteLatest = useRef(remote)
  remoteLatest.current = remote
  const bridge = useMemo(() => createBridge(remoteLatest.current, sessionId), [sessionId])
  const [runs, setRuns] = useState<readonly OuroborosRunSummary[] | undefined>(undefined)
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const [report, setReport] = useState<OuroborosRunReport | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [availability, setAvailability] = useState<ExtensionAvailability | undefined>(undefined)
  const [unbound, setUnbound] = useState(false)
  const [scope, setScope] = useState<'task' | 'all'>('task')
  const [reportPending, setReportPending] = useState(false)

  useEffect(() => {
    let live = true
    void bridge.availability()
      .then(next => {
        if (!live) return
        setAvailability(next)
        // A refusal that raced with the switch stays out of the disabled panel.
        if (next.enabled === false) setError(undefined)
      })
      .catch((cause: unknown) => {
        if (live) setError(`${t('view.failed')}: ${String(cause instanceof Error ? cause.message : cause)}`)
      })
    return () => { live = false }
  }, [bridge, t])

  const enabled = availability?.enabled !== false

  // A refusal is the only live signal that Loom turned the extension off, so
  // re-read availability before deciding whether to report the failure.
  const fail = useCallback(async (cause: unknown): Promise<void> => {
    const text = String(cause instanceof Error ? cause.message : cause)
    if (text.includes('extension_disabled')) {
      try {
        const next = await bridge.availability()
        setAvailability(next)
        if (next.enabled === false) return
      } catch {
        // Keep the original failure when availability cannot be read.
      }
    }
    setError(`${t('view.failed')}: ${text}`)
  }, [bridge, t])

  const refresh = useCallback(async (): Promise<void> => {
    setError(undefined)
    try {
      const next = await bridge.listRuns(20, scope === 'task')
      setUnbound(false)
      setRuns(next)
      setSelected(current => current ?? next[0]?.runId)
      // Reading a report costs about a second of host work, so start the first
      // few now: by the time the pointer lands on one, it is already decoded.
      for (const run of next.slice(0, 5)) void bridge.getReport(run.runId).catch(() => undefined)
    } catch (cause) {
      const text = String(cause instanceof Error ? cause.message : cause)
      if (text.includes('extension_binding_required')) {
        setUnbound(true)
        setRuns([])
        return
      }
      setRuns(current => current ?? [])
      await fail(cause)
    }
  }, [bridge, fail, scope])

  const refreshLatest = useRef(refresh)
  refreshLatest.current = refresh
  useEffect(() => {
    if (!enabled) return
    void refreshLatest.current()
    // Mount, enablement and the attribution scope only: a refresh failure
    // re-renders the error banner, and re-running this effect on that render
    // would call the extension again.
  }, [enabled, scope])

  // The Agent can start a run from the conversation, which never re-renders this
  // view. Only a run-creating call changes the list: Loom announces extension
  // calls, including this view's own reads, so any other method would feed back
  // into another refresh. The interval is a safety net for missed events.
  const latest = useRef({ refresh, subscribeCalled })
  latest.current = { refresh, subscribeCalled }
  useEffect(() => {
    if (!enabled || unbound) return
    let running = false
    const reload = (): void => {
      if (running) return
      running = true
      void latest.current.refresh().finally(() => { running = false })
    }
    const dispose = latest.current.subscribeCalled((calledSession, extensionId, method) => {
      if (calledSession === sessionId && extensionId === OUROBOROS_EXTENSION_ID && method.endsWith('create-run')) reload()
    })
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      reload()
    }, 30000)
    return () => { dispose(); clearInterval(timer) }
  }, [enabled, sessionId, unbound])

  useEffect(() => {
    if (selected === undefined) { setReport(undefined); return }
    let live = true
    setReportPending(true)
    void bridge.getReport(selected)
      .then(next => { if (live) setReport(next) })
      .catch((cause: unknown) => { if (live) void fail(cause) })
      .finally(() => { if (live) setReportPending(false) })
    return () => { live = false }
  }, [bridge, fail, selected])

  const needle = query.trim().toLowerCase()
  const visible = (runs ?? []).filter(run => needle.length === 0
    || [run.caseNames.join(' '), run.envName, t(statusKey(run.status))].join(' ').toLowerCase().includes(needle))

  const items = visible.map(run => createElement('button', {
    key: run.runId,
    type: 'button',
    onClick: () => setSelected(run.runId),
    style: {
      ...button,
      display: 'block',
      width: '100%',
      textAlign: 'left',
      border: hairline,
      borderColor: run.runId === selected ? 'var(--dsw-alias-brand-primary)' : 'transparent',
      background: run.runId === selected ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
      marginBottom: '0.3em',
      padding: '0.55em 0.7em',
    },
  },
  createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '0.45em' } },
    statusDot(run.status),
    createElement('span', { style: { flex: 1, minWidth: 0 } }, run.caseNames[0] ?? run.runId),
    run.externalRef === undefined
      ? createElement('span', {
        style: {
          flex: 'none',
          fontSize: TEXT.nano,
          padding: '0.1em 0.4em',
          borderRadius: '0.4em',
          border: hairline,
          color: 'var(--dsw-alias-text-secondary)',
        },
      }, t('view.unattributed'))
      : null,
    statusPill(run.status, t)),
  createElement('div', { style: { ...muted, fontSize: TEXT.micro, marginTop: '0.15em', display: 'flex', justifyContent: 'space-between', gap: '0.5em' } },
    createElement('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, runMeta(run, t)),
    createElement('span', { style: { flex: 'none' } }, run.startedAt.slice(11, 16)))))

  const detail = report === undefined
    ? message(t('view.empty.report'))
    : createElement('div', null,
      createElement('header', { style: { display: 'flex', alignItems: 'center', gap: '0.55em', marginBottom: '0.3em' } },
        createElement('h3', { style: { margin: 0, fontSize: TEXT.heading, fontWeight: 500, lineHeight: 1.3 } },
          report.summary.caseNames[0] ?? report.summary.runId),
        reportPending ? createElement('span', { style: { ...muted, fontSize: TEXT.nano } }, t('view.loading')) : null,
        statusPill(report.summary.status, t)),
      createElement('div', { style: { ...muted, fontSize: TEXT.small } },
        `${t('view.provider')} · ${report.environment.name || report.environment.id} · ${report.cases[0]?.caseId ?? ''}`),
      createElement('div', { style: { ...muted, fontSize: TEXT.nano, marginTop: '0.15em', fontFamily: MONO_FONT } },
        report.summary.runId),
      report.summary.status === 'passed' || report.summary.status === 'failed'
        ? completedReport(report, t)
        : report.summary.status === 'unknown'
          ? statePanel('warning', t('view.unknown.title'), t('view.unknown.body'),
            [`remote_status: ${report.summary.remoteStatus ?? 'unknown'}`, `run_id: ${report.summary.runId}`,
              `finished_at: ${report.summary.finishedAt ?? '—'}`].join('\n'))
          : report.summary.status === 'not_run'
            ? statePanel('error', t('view.notRun.title'), t('view.notRun.body'),
              `run_id: ${report.summary.runId}`)
            : createElement('div', null,
              statePanel('waiting', t('view.waiting.title'), t('view.waiting.body'), t('view.waiting.detail')),
              report.cases.flatMap(entry => entry.steps).length === 0 ? null : createElement('details', {
                style: { marginTop: '0.9em' },
              },
              createElement('summary', { style: { ...muted, cursor: 'pointer', fontSize: TEXT.small } }, t('view.planSteps')),
              report.cases.map(entry => createElement('div', { key: entry.caseId, style: { marginTop: '0.6em' } },
                entry.steps.map(step => stepBlock(step, t)))))))

  const disabled = availability?.enabled === false
  // Runs are started by the Agent, which stamps the Task reference on the way in;
  // the tab reads them and never creates one itself.
  const controls = disabled
    ? []
    : [
      createElement('button', {
        key: 'refresh',
        type: 'button',
        style: button,
        onClick: () => void refresh(),
      }, t('view.refresh')),
    ]

  return createElement('section', { style: surface, 'data-ouro-view': sessionId },
    createElement('header', { style: toolbar },
      createElement('div', { style: heading },
        createElement('h2', { style: { margin: 0, fontSize: TEXT.title, fontWeight: 500, lineHeight: 1.3 } }, t('view.title')),
        createElement('span', { style: badge }, t('view.provider'))),
      ...controls),
    disabled || error === undefined ? null : message(error, true),
    disabled
      ? centeredPanel('⏸', t('view.disabled.title'),
        t(availability?.source === 'task' ? 'view.disabled.task' : 'view.disabled.global'))
      : unbound
        ? centeredPanel('🔗', t('view.unbound.title'), t('view.unbound.body'))
      : createElement('div', { style: body },
        createElement('nav', { style: listColumn },
          createElement('div', { style: listHeader },
            createElement('strong', { style: { fontWeight: 500 } }, t('view.history')),
            createElement('span', { style: { ...muted, fontSize: TEXT.micro } }, `${visible.length} / ${runs?.length ?? 0}`)),
          createElement('div', { style: { display: 'flex', gap: '0.3em', padding: '0 0.55em 0.45em' } },
            ...(['task', 'all'] as const).map(next => createElement('button', {
              key: next,
              type: 'button',
              onClick: () => setScope(next),
              style: {
                ...button,
                flex: 1,
                border: hairline,
                borderColor: scope === next ? 'var(--dsw-alias-brand-primary)' : 'transparent',
                color: scope === next ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-text-secondary)',
                fontSize: TEXT.micro,
              },
            }, t(next === 'task' ? 'view.scope.task' : 'view.scope.all')))),
          createElement('div', { style: { padding: '0 0.55em 0.5em' } },
            createElement('input', {
              style: { ...input, width: '100%', boxSizing: 'border-box' },
              value: query,
              placeholder: t('view.searchPlaceholder'),
              onChange: (event: { currentTarget: { value: string } }) => setQuery(event.currentTarget.value),
            })),
          createElement('div', { style: listBody },
            runs === undefined
              ? message(t('view.loading'))
              : runs.length === 0
                ? message(t(scope === 'task' ? 'view.empty.task' : 'view.empty.body'))
                : visible.length === 0 ? message(t('view.noMatch')) : items)),
        createElement('section', { style: reportColumn }, detail)))
}
