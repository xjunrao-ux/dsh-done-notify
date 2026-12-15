/**
 * dsh-done-notify — a host-only DeepSeek Harness plugin that sends a Windows
 * system notification when a conversation finishes.
 *
 * Signal source (durable log + documented lifecycle event):
 *   - `session/event` folds the session's title, first user prompt, last
 *     assistant reply, and the latest `turn/end` reason.
 *   - `agent/status` tells us when the agent returns to `idle`; a short
 *     debounce then re-verifies that the agent is still idle and that no
 *     newer turn/end superseded this one before showing the toast.
 */
import { buildNotification, normalizeConfig } from './lib/format.js'
import { createState, foldEvent, foldSessionEvents, promptTitle } from './lib/state.js'
import { showToast } from './lib/notify.js'

export const name = 'dsh-done-notify'
export const inject = ['agents', 'sessions']

function describeError(error) {
  if (error && typeof error === 'object' && typeof error.message === 'string') return error.message
  return String(error)
}

/**
 * Build an `apply` function around a toast delivery implementation. Production
 * uses the bundled PowerShell notifier; tests inject a stub.
 * @param {(options: { appId: string, xml: string }) => Promise<string>} showToastImpl
 */
export function createApply(showToastImpl) {
  /** @param {import('@deepseek-ai/cordis').Context} ctx */
  return function apply(ctx, rawConfig) {
    const cfg = normalizeConfig(rawConfig)
    const log = ctx.logger('dsh-done-notify')

    /** @type {Map<string, ReturnType<typeof createState>>} */
    const states = new Map()
    /** Session ids whose latest endSeq has already produced a notification. */
    const notified = new Map()
    /** @type {Map<string, { timer: ReturnType<typeof setTimeout>, endSeq: number }>} */
    const timers = new Map()

    const ensureState = (sessionId, session) => {
      let state = states.get(sessionId)
      if (state) return state
      state = foldSessionEvents(session && session.events)
      states.set(sessionId, state)
      return state
    }

    const clearTimer = (sessionId) => {
      const entry = timers.get(sessionId)
      if (!entry) return
      clearTimeout(entry.timer)
      timers.delete(sessionId)
    }

    const isRootAgent = (agent, sessionId) => {
      if (typeof ctx.agents?.roots !== 'function') return false
      let roots
      try {
        roots = ctx.agents.roots()
      } catch {
        return false
      }
      if (!Array.isArray(roots)) return false
      return roots.some((root) => root === agent || root?.id === sessionId || root?.session?.id === sessionId)
    }

    const shouldNotify = (kind) => {
      if (kind === 'aborted') return cfg.notifyOnAbort
      if (kind === 'error') return cfg.notifyOnError
      if (kind === 'unknown') return false
      return true
    }

    const deliver = async (sessionId, endSeq) => {
      try {
        // Re-verify at fire time: a new turn may have started during the debounce.
        const live = typeof ctx.agents?.get === 'function' ? ctx.agents.get(sessionId) : undefined
        if (!live || live.status !== 'idle') return
        if (live.inbox && live.inbox.hasPending) return

        const state = states.get(sessionId)
        if (!state || state.lastEndSeq !== endSeq) return
        if (notified.get(sessionId) === endSeq) return
        if (!cfg.enabled) return

        const titleSource = state.title || promptTitle(state.firstPrompt)
        const info = buildNotification(cfg, {
          sessionTitle: titleSource,
          previewText: state.previewText,
          reasonKind: state.lastReasonKind,
          errorMessage: state.errorMessage,
        })

        // Mark before awaiting the child process so overlapping deliveries stay
        // single-shot; roll back on failure so a later idle/turn can try again.
        notified.set(sessionId, endSeq)
        try {
          await showToastImpl({ appId: info.appId, xml: info.xml })
          log.info(`notified session ${sessionId} (${info.kind})`)
        } catch (error) {
          notified.delete(sessionId)
          log.warn(`failed to show Windows notification: ${describeError(error)}`)
        }
      } catch (error) {
        log.warn(`completion notification failed: ${describeError(error)}`)
      }
    }

    const schedule = (sessionId, endSeq) => {
      clearTimer(sessionId)
      const timer = setTimeout(() => {
        timers.delete(sessionId)
        void deliver(sessionId, endSeq)
      }, cfg.debounceMs)
      if (typeof timer.unref === 'function') timer.unref()
      timers.set(sessionId, { timer, endSeq })
    }

    ctx.effect(() => () => {
      for (const entry of timers.values()) clearTimeout(entry.timer)
      timers.clear()
      states.clear()
      notified.clear()
    }, 'done-notify:timers')

    // Fold durable events into per-session state. Observer errors are contained
    // so the conversation can never fail because of this plugin.
    ctx.on('session/event', (session, event) => {
      try {
        const sessionId = session?.id
        if (typeof sessionId !== 'string' || !sessionId || !event) return
        const state = ensureState(sessionId, session)
        foldEvent(state, event)
      } catch (error) {
        log.warn(`failed to track session event: ${describeError(error)}`)
      }
    })

    ctx.on('session/disposed', (session) => {
      const sessionId = session?.id
      if (typeof sessionId !== 'string' || !sessionId) return
      clearTimer(sessionId)
      states.delete(sessionId)
      notified.delete(sessionId)
    })

    ctx.on('agent/status', (payload) => {
      try {
        const agent = payload?.agent
        const status = payload?.status
        if (!agent || typeof status !== 'string') return
        const sessionId = agent.session?.id ?? agent.id
        if (typeof sessionId !== 'string' || !sessionId) return

        if (status !== 'idle') {
          // A new running interval began; cancel any pending completion toast.
          clearTimer(sessionId)
          return
        }
        if (!cfg.enabled) return
        if (!isRootAgent(agent, sessionId) && !cfg.includeSubagents) return

        const state = ensureState(sessionId, agent.session)
        if (state.lastEndSeq < 0) return
        if (!shouldNotify(state.lastReasonKind)) return
        const endSeq = state.lastEndSeq
        if (notified.get(sessionId) === endSeq) return
        schedule(sessionId, endSeq)
      } catch (error) {
        log.warn(`failed to handle agent status: ${describeError(error)}`)
      }
    })

    log.info(`ready (locale=${cfg.locale}, appId=${cfg.appId}, debounce=${cfg.debounceMs}ms)`)
  }
}

export const apply = createApply(showToast)

// Re-exported for focused tests of the pure helpers.
export { createState, foldEvent }
