/**
 * Locale dictionary owned by the Ouroboros test view.
 *
 * The view renders product text through this namespace so the tab label and the
 * panel follow the active locale instead of carrying literals.
 */
import type { OuroborosRunStatus } from '../contract.ts'

export const NS = 'ouroboros'

export interface OuroborosLocaleKey {
  readonly 'view.tab': string
  readonly 'view.title': string
  readonly 'view.provider': string
  readonly 'view.refresh': string
  readonly 'view.searchPlaceholder': string
  readonly 'view.noMatch': string
  readonly 'view.empty.title': string
  readonly 'view.empty.body': string
  readonly 'view.disabled.title': string
  readonly 'view.disabled.task': string
  readonly 'view.disabled.global': string
  readonly 'view.unbound.title': string
  readonly 'view.unbound.body': string
  readonly 'view.empty.report': string
  readonly 'view.loading': string
  readonly 'view.failed': string
  readonly 'view.environment': string
  readonly 'view.startedAt': string
  readonly 'view.runId': string
  readonly 'view.history': string
  readonly 'view.scope.task': string
  readonly 'view.scope.all': string
  readonly 'view.empty.task': string
  readonly 'view.unattributed': string
  readonly 'view.steps': string
  readonly 'view.cleanup': string
  readonly 'view.responsePreview': string
  readonly 'view.copy': string
  readonly 'view.copied': string
  readonly 'view.copyFailed': string
  readonly 'view.cases': string
  readonly 'view.assertions': string
  readonly 'view.duration': string
  readonly 'view.status': string
  readonly 'view.waiting.title': string
  readonly 'view.waiting.body': string
  readonly 'view.waiting.detail': string
  readonly 'view.unknown.title': string
  readonly 'view.unknown.body': string
  readonly 'view.notRun.title': string
  readonly 'view.notRun.body': string
  readonly 'view.planSteps': string
  readonly 'view.noCleanup': string
  readonly 'view.cleanupFailed': string
  readonly 'view.stepsCount': string
  readonly 'view.cleanupCount': string
  readonly 'view.meta.awaiting': string
  readonly 'view.meta.reconcile': string
  readonly 'view.meta.notRun': string
  readonly 'status.queued': string
  readonly 'status.running': string
  readonly 'status.passed': string
  readonly 'status.failed': string
  readonly 'status.unknown': string
  readonly 'status.not_run': string
}

/** One translate function bound to this namespace. */
export type OuroborosTranslate = (key: keyof OuroborosLocaleKey) => string

export const zh: OuroborosLocaleKey = {
  'view.tab': '测试',
  'view.title': '接口测试',
  'view.provider': 'Ouroboros',
  'view.refresh': '刷新',
  'view.searchPlaceholder': '搜索用例、环境或状态',
  'view.noMatch': '没有匹配的执行记录',
  'view.empty.title': '尚无接口测试',
  'view.empty.body': '接口改动完成并通过现有检查后，Agent 会生成一个聚焦用例、保存草稿并执行。最终步骤、断言和报告会显示在这里。',
  'view.disabled.title': '接口测试扩展已关闭',
  'view.disabled.task': '「测试」能力由 Ouroboros 扩展提供，当前任务把它关掉了。在任务设置 → 扩展 里打开后即可使用。',
  'view.disabled.global': '「测试」能力由 Ouroboros 扩展提供，Loom 设置里把它全局关闭了。在设置 → 扩展 里打开后即可使用。',
  'view.unbound.title': '当前会话未绑定任务',
  'view.unbound.body': '请从任务工作台打开会话，再查看执行记录。',
  'view.empty.report': '选择左侧执行记录查看报告',
  'view.loading': '加载中…',
  'view.failed': '请求失败',
  'view.environment': '环境',
  'view.startedAt': '开始时间',
  'view.runId': '执行 ID',
  'view.history': '执行记录',
  'view.scope.task': '本任务',
  'view.scope.all': '全部',
  'view.empty.task': '这个任务还没有执行记录。让 Agent 跑一个用例，结果会自动出现在这里。',
  'view.unattributed': '未归属',
  'view.steps': '执行步骤',
  'view.cleanup': 'Cleanup',
  'view.responsePreview': '响应预览',
  'view.copy': '复制',
  'view.copied': '已复制',
  'view.copyFailed': '复制失败',
  'view.cases': '用例',
  'view.assertions': '断言',
  'view.duration': '耗时',
  'view.status': '状态',
  'view.waiting.title': '正在等待 Provider 返回最终报告',
  'view.waiting.body': '当前 Provider 只提供完成后的报告，因此不伪造逐步进度。页面和会话仍可正常操作。',
  'view.waiting.detail': 'phase: waiting_for_final_report\nlive_step_stream: unavailable\nautomatic_retry: disabled',
  'view.unknown.title': '本地等待结束，远端结果尚不确定',
  'view.unknown.body': '这次运行不会被标记为通过或失败，也不会自动重跑。',
  'view.notRun.title': '用例未执行',
  'view.notRun.body': '这是准备阶段的结果，不计入通过率，也不会产生执行 ID。',
  'view.planSteps': '计划步骤（尚未执行）',
  'view.noCleanup': '无需清理',
  'view.cleanupFailed': '失败',
  'view.stepsCount': '{count} 个业务步骤 · {passed}/{total} 业务断言通过',
  'view.cleanupCount': '{count} 个清理步骤 · {passed}/{total} cleanup 断言通过',
  'view.meta.awaiting': '等待最终报告',
  'view.meta.reconcile': '需要人工对账',
  'view.meta.notRun': '未执行',
  'status.queued': '排队中',
  'status.running': '执行中',
  'status.passed': '通过',
  'status.failed': '失败',
  'status.unknown': '未知',
  'status.not_run': '未执行',
}

export const en: OuroborosLocaleKey = {
  'view.tab': 'Tests',
  'view.title': 'API tests',
  'view.provider': 'Ouroboros',
  'view.refresh': 'Refresh',
  'view.searchPlaceholder': 'Search case, environment or status',
  'view.noMatch': 'No matching run',
  'view.empty.title': 'No API tests yet',
  'view.empty.body': 'Once an API change passes the existing checks, the Agent writes one focused case, saves the draft and runs it. The steps, assertions and report appear here.',
  'view.disabled.title': 'The API test extension is turned off',
  'view.disabled.task': 'The Tests tab is served by the Ouroboros extension, and this task turned it off. Switch it back on under Task settings → Extensions.',
  'view.disabled.global': 'The Tests tab is served by the Ouroboros extension, which Loom settings turned off globally. Switch it back on under Settings → Extensions.',
  'view.unbound.title': 'This session is not bound to a task',
  'view.unbound.body': 'Open the session from a task workbench to read its run history.',
  'view.empty.report': 'Select a run to read its report',
  'view.loading': 'Loading…',
  'view.failed': 'Request failed',
  'view.environment': 'Environment',
  'view.startedAt': 'Started',
  'view.runId': 'Run id',
  'view.history': 'Run history',
  'view.scope.task': 'This task',
  'view.scope.all': 'All',
  'view.empty.task': 'This task has no runs yet. Ask the Agent to run a case and it appears here.',
  'view.unattributed': 'Unattributed',
  'view.steps': 'Steps',
  'view.cleanup': 'Cleanup',
  'view.responsePreview': 'Response preview',
  'view.copy': 'Copy',
  'view.copied': 'Copied',
  'view.copyFailed': 'Copy failed',
  'view.cases': 'Cases',
  'view.assertions': 'Assertions',
  'view.duration': 'Duration',
  'view.status': 'Status',
  'view.waiting.title': 'Waiting for the provider to return the final report',
  'view.waiting.body': 'This provider only publishes a finished report, so no step progress is shown. The page and the conversation stay usable.',
  'view.waiting.detail': 'phase: waiting_for_final_report\nlive_step_stream: unavailable\nautomatic_retry: disabled',
  'view.unknown.title': 'The local wait ended without a remote verdict',
  'view.unknown.body': 'This run is neither a pass nor a failure, and it will not be retried automatically.',
  'view.notRun.title': 'The case did not run',
  'view.notRun.body': 'This is a preparation result: it does not count towards the pass rate and produced no run id.',
  'view.planSteps': 'Planned steps (not executed yet)',
  'view.noCleanup': 'No cleanup needed',
  'view.cleanupFailed': 'failed',
  'view.stepsCount': '{count} business steps · {passed}/{total} business assertions passed',
  'view.cleanupCount': '{count} cleanup steps · {passed}/{total} cleanup assertions passed',
  'view.meta.awaiting': 'Awaiting final report',
  'view.meta.reconcile': 'Needs reconciliation',
  'view.meta.notRun': 'Not run',
  'status.queued': 'Queued',
  'status.running': 'Running',
  'status.passed': 'Passed',
  'status.failed': 'Failed',
  'status.unknown': 'Unknown',
  'status.not_run': 'Not run',
}

/**
 * Name the dictionary key that carries one run status.
 *
 * @param status - the Workloom status a run or case reports.
 * @returns the locale key holding the human label for that status.
 */
export function statusKey(status: OuroborosRunStatus): keyof OuroborosLocaleKey {
  switch (status) {
    case 'queued': return 'status.queued'
    case 'running': return 'status.running'
    case 'passed': return 'status.passed'
    case 'failed': return 'status.failed'
    case 'unknown': return 'status.unknown'
    case 'not_run': return 'status.not_run'
  }
}
