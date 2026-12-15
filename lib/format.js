/**
 * Pure configuration, text, and toast-XML formatting helpers for dsh-done-notify.
 * Nothing in this module touches the host, the filesystem, or child processes,
 * so it can be unit-tested directly with Node.
 */

/** Defaults used when a config field is missing or invalid. */
export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  locale: 'zh',
  title: 'DeepSeek Harness',
  preview: true,
  previewLength: 80,
  includeSubagents: false,
  notifyOnError: true,
  notifyOnAbort: false,
  sound: true,
  appId: 'com.deepseek.dsh',
  debounceMs: 400,
})

/** Maximum code points kept from a session title in the toast heading. */
export const TITLE_LENGTH = 40
/** Maximum code points kept for the first-user-message fallback title. */
export const FIRST_PROMPT_LENGTH = 40
/** Upper bound for cached preview/prompt text per session. */
export const MAX_TEXT_CACHE = 4000

const LOCALES = {
  zh: {
    emptySessionTitle: '新对话',
    errorPrefix: '出错：',
    status: {
      completed: '已完成',
      'max-tokens': '达到长度上限',
      error: '出错',
      aborted: '已取消',
      blocked: '已阻止',
      unknown: '已结束',
    },
    fallbackBody: {
      completed: '回复已生成，点击查看详情',
      'max-tokens': '回复达到长度上限，点击查看详情',
      error: '对话执行出错，请查看详情',
      aborted: '对话已取消',
      blocked: '对话被阻止，请查看详情',
      unknown: '对话已结束',
    },
  },
  en: {
    emptySessionTitle: 'New conversation',
    errorPrefix: 'Error: ',
    status: {
      completed: 'Completed',
      'max-tokens': 'Max tokens reached',
      error: 'Error',
      aborted: 'Cancelled',
      blocked: 'Blocked',
      unknown: 'Ended',
    },
    fallbackBody: {
      completed: 'Reply is ready. Click to view the conversation.',
      'max-tokens': 'Reply stopped at the length limit. Click to view.',
      error: 'The conversation failed. Click to view details.',
      aborted: 'The conversation was cancelled.',
      blocked: 'The conversation was blocked. Click to view details.',
      unknown: 'The conversation ended.',
    },
  },
}

const REASON_KINDS = new Set(['completed', 'max-tokens', 'error', 'aborted', 'blocked'])

function collapse(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function clipCodePoints(text, max) {
  const chars = Array.from(text)
  if (chars.length <= max) return text
  if (max <= 0) return ''
  return `${chars.slice(0, max).join('')}…`
}

function boolOr(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

function intOr(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

function stringOr(value, fallback, max) {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (!trimmed) return fallback
  return Array.from(trimmed).slice(0, max).join('')
}

/** Normalize raw Cordis plugin config into a complete, typed config object. */
export function normalizeConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const localeRaw = typeof src.locale === 'string' ? src.locale.trim().toLowerCase() : ''
  return Object.freeze({
    enabled: boolOr(src.enabled, DEFAULT_CONFIG.enabled),
    locale: localeRaw.startsWith('en') ? 'en' : 'zh',
    title: stringOr(src.title, DEFAULT_CONFIG.title, 60),
    preview: boolOr(src.preview, DEFAULT_CONFIG.preview),
    previewLength: intOr(src.previewLength, DEFAULT_CONFIG.previewLength, 10, 240),
    includeSubagents: boolOr(src.includeSubagents, DEFAULT_CONFIG.includeSubagents),
    notifyOnError: boolOr(src.notifyOnError, DEFAULT_CONFIG.notifyOnError),
    notifyOnAbort: boolOr(src.notifyOnAbort, DEFAULT_CONFIG.notifyOnAbort),
    sound: boolOr(src.sound, DEFAULT_CONFIG.sound),
    appId: stringOr(src.appId, DEFAULT_CONFIG.appId, 200),
    debounceMs: intOr(src.debounceMs, DEFAULT_CONFIG.debounceMs, 0, 5000),
  })
}

/** Resolve the active locale's label table. */
export function resolveLocale(cfg) {
  return LOCALES[cfg?.locale] ?? LOCALES.zh
}

/** Map a turn/end `reason` value to one of the known reason kinds. */
export function normalizeReasonKind(reason) {
  const kind = typeof reason === 'string'
    ? reason
    : reason && typeof reason === 'object'
      ? reason.kind
      : undefined
  return REASON_KINDS.has(kind) ? kind : 'unknown'
}

/** Collapse whitespace and trim. */
export function collapseText(value) {
  return collapse(value)
}

/** Extract visible text from a message content value (string or content-block array). */
export function extractContentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (typeof block === 'string') {
      parts.push(block)
    } else if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/** Truncate by Unicode code points, appending an ellipsis when clipped. */
export function truncateText(text, max) {
  return clipCodePoints(text, max)
}

/** Escape text for safe embedding inside the toast XML. */
export function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Build a ToastGeneric payload with optional default notification sound. */
export function buildToastXml({ title, heading, preview, sound = true }) {
  const lines = [title, heading, preview]
    .map((line) => collapse(line))
    .filter((line) => line.length > 0)
    .map((line) => `<text>${xmlEscape(line)}</text>`)
    .join('')
  const audio = sound
    ? '<audio src="ms-winsoundevent:Notification.Default"/>'
    : '<audio silent="true"/>'
  return `<toast><visual><binding template="ToastGeneric">${lines}</binding></visual>${audio}</toast>`
}

/**
 * Build the complete notification payload for one finished conversation.
 * @param {ReturnType<typeof normalizeConfig>} cfg
 * @param {{ sessionTitle?: string, previewText?: string, reasonKind?: string, errorMessage?: string }} info
 */
export function buildNotification(cfg, info = {}) {
  const loc = resolveLocale(cfg)
  const kind = normalizeReasonKind(info.reasonKind)
  const statusLabel = loc.status[kind] ?? loc.status.unknown
  const rawTitle = collapse(info.sessionTitle)
  const sessionTitle = rawTitle ? clipCodePoints(rawTitle, TITLE_LENGTH) : loc.emptySessionTitle
  const heading = `${sessionTitle} · ${statusLabel}`

  let preview = ''
  if (cfg.preview) {
    const assistantText = collapse(info.previewText)
    if (kind === 'error') {
      const errorText = collapse(info.errorMessage)
      if (errorText) preview = clipCodePoints(`${loc.errorPrefix}${errorText}`, cfg.previewLength)
      else if (assistantText) preview = clipCodePoints(assistantText, cfg.previewLength)
    } else if (assistantText) {
      preview = clipCodePoints(assistantText, cfg.previewLength)
    }
    if (!preview) preview = loc.fallbackBody[kind] ?? loc.fallbackBody.unknown
  }

  const xml = buildToastXml({ title: cfg.title, heading, preview, sound: cfg.sound })
  return { appId: cfg.appId, xml, heading, preview, kind, sessionTitle, statusLabel }
}
