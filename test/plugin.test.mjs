import test from 'node:test'
import assert from 'node:assert/strict'
import { createApply } from '../index.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function createHarness(rawConfig = {}, options = {}) {
  const listeners = new Map()
  const disposers = []
  const logs = []
  const toasts = []
  const agents = new Map()

  let toastAttempts = 0
  const defaultToast = async (payload) => {
    toastAttempts += 1
    toasts.push(payload)
    return 'ok'
  }
  const toastImpl = options.toastImpl
    ? async (payload) => {
        toastAttempts += 1
        return options.toastImpl(payload)
      }
    : defaultToast

  const ctx = {
    on(event, handler) {
      const list = listeners.get(event) ?? []
      list.push(handler)
      listeners.set(event, list)
      return () => {
        const current = listeners.get(event) ?? []
        listeners.set(event, current.filter((h) => h !== handler))
      }
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => {}
    },
    logger() {
      return {
        info: (message) => logs.push(['info', message]),
        warn: (message) => logs.push(['warn', message]),
        error: (message) => logs.push(['error', message]),
      }
    },
    agents: {
      roots() {
        return [...agents.values()].filter((agent) => agent.isRoot !== false)
      },
      list() {
        return [...agents.values()]
      },
      get(id) {
        return agents.get(id)
      },
    },
  }

  createApply(toastImpl)(ctx, { debounceMs: 25, previewLength: 60, ...rawConfig })

  const emit = (event, ...args) => {
    for (const handler of [...(listeners.get(event) ?? [])]) handler(...args)
  }

  const makeSession = (id, seed = []) => {
    let seq = seed.reduce((max, event) => Math.max(max, event?.seq ?? 0), 0)
    return {
      id,
      events: [...seed],
      push(type, data) {
        const event = { seq: ++seq, type, data }
        this.events = [...this.events, event]
        emit('session/event', this, event)
        return event
      },
      appendSilently(type, data) {
        const event = { seq: ++seq, type, data }
        this.events = [...this.events, event]
        return event
      },
    }
  }

  const makeAgent = (id, { root = true, session } = {}) => {
    const agent = {
      id,
      status: 'idle',
      isRoot: root,
      session: session ?? makeSession(id),
      inbox: { hasPending: false },
    }
    agents.set(id, agent)
    return agent
  }

  const setStatus = (agent, status) => {
    agent.status = status
    emit('agent/status', { agent, status })
  }

  const runTurn = (agent, { turn = 1, title, prompt = '请帮我处理这个问题', reply = '最终回复内容', reason = { kind: 'completed' }, assistantText = true } = {}) => {
    setStatus(agent, 'running')
    const session = agent.session
    if (title !== undefined) session.push('session/title', { title })
    session.push('user/message', { role: 'user', content: [{ type: 'text', text: prompt }], source: { kind: 'user' } })
    session.push('turn/start', { turn })
    if (assistantText) {
      session.push('assistant/message', {
        turn,
        step: 1,
        message: { role: 'assistant', content: [{ type: 'text', text: reply }] },
      })
    }
    session.push('turn/end', { turn, reason })
    setStatus(agent, 'idle')
  }

  return {
    ctx,
    logs,
    toasts,
    agents,
    emit,
    makeSession,
    makeAgent,
    setStatus,
    runTurn,
    get toastAttempts() {
      return toastAttempts
    },
    dispose() {
      for (const dispose of disposers.splice(0)) dispose()
    },
  }
}

test('notifies once when a root agent finishes a turn', async () => {
  const h = createHarness()
  const agent = h.makeAgent('s1')
  h.runTurn(agent, { title: '写一个通知插件', reply: '插件已经写好，本轮结束后你会收到通知。' })
  await sleep(80)
  assert.equal(h.toasts.length, 1)
  assert.equal(h.toasts[0].appId, 'com.deepseek.dsh')
  assert.ok(h.toasts[0].xml.includes('<text>写一个通知插件 · 已完成</text>'))
  assert.ok(h.toasts[0].xml.includes('插件已经写好'))
  assert.ok(h.logs.some(([level, message]) => level === 'info' && message.includes('notified session s1')))
})

test('falls back to the first user prompt as the session title', async () => {
  const h = createHarness()
  const agent = h.makeAgent('s1')
  h.runTurn(agent, { prompt: '帮我总结这份文档', reply: '总结如下' })
  await sleep(80)
  assert.equal(h.toasts.length, 1)
  assert.ok(h.toasts[0].xml.includes('<text>帮我总结这份文档 · 已完成</text>'))
})

test('ignores subagents by default and notifies them when includeSubagents is true', async () => {
  const off = createHarness()
  const childOff = off.makeAgent('child', { root: false })
  off.runTurn(childOff, { reply: '子代理回复' })
  await sleep(80)
  assert.equal(off.toasts.length, 0)

  const on = createHarness({ includeSubagents: true })
  const childOn = on.makeAgent('child', { root: false })
  on.runTurn(childOn, { reply: '子代理回复' })
  await sleep(80)
  assert.equal(on.toasts.length, 1)
  assert.ok(on.toasts[0].xml.includes('子代理回复'))
})

test('respects notifyOnAbort and notifyOnError switches', async () => {
  const defaults = createHarness()
  const a = defaults.makeAgent('s1')
  defaults.runTurn(a, { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } })
  await sleep(80)
  assert.equal(defaults.toasts.length, 0)

  const allowAbort = createHarness({ notifyOnAbort: true })
  const b = allowAbort.makeAgent('s1')
  allowAbort.runTurn(b, { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } })
  await sleep(80)
  assert.equal(allowAbort.toasts.length, 1)
  assert.ok(allowAbort.toasts[0].xml.includes('已取消'))

  const noError = createHarness({ notifyOnError: false })
  const c = noError.makeAgent('s1')
  noError.runTurn(c, { turn: 1, reason: { kind: 'error', error: { message: 'boom' } } })
  await sleep(80)
  assert.equal(noError.toasts.length, 0)

  const withError = createHarness()
  const d = withError.makeAgent('s1')
  withError.runTurn(d, { turn: 1, reason: { kind: 'error', error: { message: 'LLM timeout' } } })
  await sleep(80)
  assert.equal(withError.toasts.length, 1)
  assert.ok(withError.toasts[0].xml.includes('出错：LLM timeout'))
  assert.ok(withError.toasts[0].xml.includes('· 出错'))
})

test('does not notify while the inbox still has pending work', async () => {
  const h = createHarness()
  const agent = h.makeAgent('s1')
  agent.inbox.hasPending = true
  h.runTurn(agent)
  await sleep(80)
  assert.equal(h.toasts.length, 0)
})

test('cancels a pending toast when a new running interval starts', async () => {
  const h = createHarness({ debounceMs: 45 })
  const agent = h.makeAgent('s1')
  h.runTurn(agent, { reply: '第一轮' })
  h.setStatus(agent, 'running')
  await sleep(100)
  assert.equal(h.toasts.length, 0)
})

test('does not duplicate a toast when idle is announced again', async () => {
  const h = createHarness()
  const agent = h.makeAgent('s1')
  h.runTurn(agent, { reply: '只通知一次' })
  await sleep(80)
  assert.equal(h.toasts.length, 1)
  h.setStatus(agent, 'idle')
  await sleep(80)
  assert.equal(h.toasts.length, 1)
})

test('a newer turn supersedes a toast still waiting in the debounce window', async () => {
  const h = createHarness({ debounceMs: 45 })
  const agent = h.makeAgent('s1')
  h.runTurn(agent, { turn: 1, reply: '第一轮回复' })
  h.runTurn(agent, { turn: 2, reply: '第二轮回复' })
  await sleep(110)
  assert.equal(h.toasts.length, 1)
  assert.ok(h.toasts[0].xml.includes('第二轮回复'))
  assert.ok(!h.toasts[0].xml.includes('第一轮回复'))
})

test('rebuilds state from session.events when loaded after the turn already finished', async () => {
  const h = createHarness()
  const session = h.makeSession('old')
  session.appendSilently('session/title', { title: '历史会话' })
  session.appendSilently('user/message', { role: 'user', content: [{ type: 'text', text: '历史问题' }], source: { kind: 'user' } })
  session.appendSilently('turn/start', { turn: 1 })
  session.appendSilently('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '历史回复' }] } })
  session.appendSilently('turn/end', { turn: 1, reason: { kind: 'completed' } })
  const agent = h.makeAgent('old', { session })
  h.setStatus(agent, 'idle')
  await sleep(80)
  assert.equal(h.toasts.length, 1)
  assert.ok(h.toasts[0].xml.includes('历史会话 · 已完成'))
  assert.ok(h.toasts[0].xml.includes('历史回复'))
})

test('does not notify for an agent that has no completed turn on record', async () => {
  const h = createHarness()
  const agent = h.makeAgent('fresh')
  h.setStatus(agent, 'idle')
  await sleep(80)
  assert.equal(h.toasts.length, 0)
})

test('a failed toast is logged and can be retried by a later idle', async () => {
  let fails = 1
  const h = createHarness({}, {
    toastImpl: async () => {
      if (fails-- > 0) throw new Error('powershell exploded')
      return 'ok'
    },
  })
  const agent = h.makeAgent('s1')
  h.runTurn(agent, { reply: '重试回复' })
  await sleep(80)
  assert.equal(h.toastAttempts, 1)
  assert.ok(h.logs.some(([level, message]) => level === 'warn' && message.includes('powershell exploded')))

  h.setStatus(agent, 'idle')
  await sleep(80)
  assert.equal(h.toastAttempts, 2)
  assert.ok(h.logs.some(([level, message]) => level === 'info' && message.includes('notified session s1')))
})

test('a pending toast is dropped when the session is disposed', async () => {
  const h = createHarness({ debounceMs: 45 })
  const agent = h.makeAgent('s1')
  h.runTurn(agent, { reply: '即将销毁' })
  h.emit('session/disposed', agent.session)
  await sleep(100)
  assert.equal(h.toasts.length, 0)
})

test('disposing the plugin effect clears pending timers', async () => {
  const h = createHarness({ debounceMs: 45 })
  const agent = h.makeAgent('s1')
  h.runTurn(agent, { reply: '卸载前' })
  h.dispose()
  await sleep(100)
  assert.equal(h.toasts.length, 0)
})

test('malformed listener payloads never throw out of the plugin', async () => {
  const h = createHarness()
  assert.doesNotThrow(() => {
    h.emit('session/event', null, null)
    h.emit('session/event', { id: '' }, { type: 'turn/end' })
    h.emit('agent/status', null)
    h.emit('agent/status', { agent: { id: 'x', session: { id: 'x' } }, status: 'idle' })
    h.emit('session/disposed', null)
  })
})
