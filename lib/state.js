/**
 * Per-session folding of durable session events into the small amount of state
 * needed for one completion notification (title, reply preview, last outcome).
 * Folding is idempotent per event, so a state can be rebuilt by replaying the
 * session log after a reload and still stay in sync with live events.
 */
import {
  MAX_TEXT_CACHE,
  collapseText,
  extractContentText,
  normalizeReasonKind,
  truncateText,
} from './format.js'

function bound(text) {
  return text.length > MAX_TEXT_CACHE ? text.slice(0, MAX_TEXT_CACHE) : text
}

function errorMessageOf(reason) {
  if (!reason || typeof reason !== 'object') return ''
  const error = reason.error
  if (typeof error === 'string') return collapseText(error)
  if (error && typeof error === 'object' && typeof error.message === 'string') return collapseText(error.message)
  return ''
}

/** Create empty tracked state for one session. */
export function createState() {
  return {
    title: '',
    firstPrompt: '',
    previewText: '',
    errorMessage: '',
    lastReasonKind: null,
    lastEndSeq: -1,
    lastTurn: -1,
  }
}

/** Fold one session event into the tracked state (mutates and returns `state`). */
export function foldEvent(state, event) {
  if (!event || typeof event !== 'object') return state
  const data = event.data && typeof event.data === 'object' ? event.data : {}

  switch (event.type) {
    case 'session/title': {
      const title = typeof data.title === 'string' ? data.title.trim() : ''
      if (title) state.title = bound(title)
      break
    }
    case 'user/message': {
      if (!state.firstPrompt) {
        const source = data.source
        const fromUser = !source || source.kind === 'user'
        if (fromUser) {
          const text = collapseText(extractContentText(data.content))
          if (text) state.firstPrompt = bound(text)
        }
      }
      break
    }
    case 'assistant/message': {
      const message = data.message && typeof data.message === 'object' ? data.message : data
      const text = collapseText(extractContentText(message.content))
      if (text) state.previewText = bound(text)
      break
    }
    case 'turn/start': {
      state.previewText = ''
      state.errorMessage = ''
      break
    }
    case 'turn/end': {
      const reason = data.reason
      state.lastReasonKind = normalizeReasonKind(reason)
      state.lastEndSeq = typeof event.seq === 'number' ? event.seq : state.lastEndSeq + 1
      state.lastTurn = typeof data.turn === 'number' ? data.turn : state.lastTurn
      state.errorMessage = bound(errorMessageOf(reason))
      break
    }
    default:
      break
  }
  return state
}

/** Build a state by replaying all recorded events of a session. */
export function foldSessionEvents(events) {
  const state = createState()
  if (Array.isArray(events)) {
    for (const event of events) {
      try {
        foldEvent(state, event)
      } catch {
        // A malformed historical event must never prevent notifications.
      }
    }
  }
  return state
}

/** A compact title fallback derived from the first real user prompt. */
export function promptTitle(firstPrompt, maxLength = 40) {
  const text = collapseText(firstPrompt)
  return text ? truncateText(text, maxLength) : ''
}
