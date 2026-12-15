import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_CONFIG,
  buildNotification,
  buildToastXml,
  extractContentText,
  normalizeConfig,
  normalizeReasonKind,
  truncateText,
  xmlEscape,
} from '../lib/format.js'
import { createState, foldEvent, foldSessionEvents, promptTitle } from '../lib/state.js'

test('normalizeConfig fills defaults and clamps invalid values', () => {
  const cfg = normalizeConfig(undefined)
  for (const [key, value] of Object.entries(DEFAULT_CONFIG)) {
    assert.equal(cfg[key], value, `default ${key}`)
  }
  const custom = normalizeConfig({
    enabled: false,
    locale: 'en-US',
    title: '  My DSH  ',
    preview: false,
    previewLength: 9999,
    includeSubagents: true,
    notifyOnError: false,
    notifyOnAbort: true,
    sound: false,
    appId: '  com.example.app  ',
    debounceMs: -5,
  })
  assert.equal(custom.enabled, false)
  assert.equal(custom.locale, 'en')
  assert.equal(custom.title, 'My DSH')
  assert.equal(custom.preview, false)
  assert.equal(custom.previewLength, 240)
  assert.equal(custom.includeSubagents, true)
  assert.equal(custom.notifyOnError, false)
  assert.equal(custom.notifyOnAbort, true)
  assert.equal(custom.sound, false)
  assert.equal(custom.appId, 'com.example.app')
  assert.equal(custom.debounceMs, 0)
})

test('normalizeReasonKind accepts known kinds and maps unknown to unknown', () => {
  assert.equal(normalizeReasonKind({ kind: 'completed' }), 'completed')
  assert.equal(normalizeReasonKind({ kind: 'max-tokens' }), 'max-tokens')
  assert.equal(normalizeReasonKind({ kind: 'error', error: { message: 'x' } }), 'error')
  assert.equal(normalizeReasonKind({ kind: 'aborted', reason: 'user' }), 'aborted')
  assert.equal(normalizeReasonKind({ kind: 'blocked' }), 'blocked')
  assert.equal(normalizeReasonKind(null), 'unknown')
  assert.equal(normalizeReasonKind({ kind: 'something-new' }), 'unknown')
})

test('extractContentText keeps only visible text blocks', () => {
  assert.equal(extractContentText('hello'), 'hello')
  assert.equal(
    extractContentText([
      { type: 'reasoning', text: 'secret thoughts' },
      { type: 'text', text: '第一段' },
      { type: 'tool-call', toolName: 'bash', args: {} },
      { type: 'text', text: '第二段' },
    ]),
    '第一段\n第二段',
  )
  assert.equal(extractContentText(undefined), '')
})

test('truncateText and xmlEscape are surrogate-safe and XML-safe', () => {
  assert.equal(truncateText('你好世界', 2), '你好…')
  assert.equal(truncateText('abc', 10), 'abc')
  assert.equal(xmlEscape(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&apos;')
})

test('buildToastXml embeds title, heading, preview and sound control', () => {
  const xml = buildToastXml({ title: 'DSH', heading: '会话 · 已完成', preview: '回复<内容>', sound: true })
  assert.match(xml, /^<toast><visual><binding template="ToastGeneric">/)
  assert.ok(xml.includes('<text>DSH</text>'))
  assert.ok(xml.includes('<text>会话 · 已完成</text>'))
  assert.ok(xml.includes('<text>回复&lt;内容&gt;</text>'))
  assert.ok(xml.includes('ms-winsoundevent:Notification.Default'))
  const silent = buildToastXml({ title: 'DSH', heading: 'h', preview: '', sound: false })
  assert.ok(silent.includes('<audio silent="true"/>'))
  assert.ok(!silent.includes('<text></text>'))
})

test('buildNotification shows Chinese session title, status, and reply preview', () => {
  const cfg = normalizeConfig({})
  const n = buildNotification(cfg, {
    sessionTitle: '帮我写一个通知插件',
    previewText: '插件已经创建好并安装完成，本轮结束后你应当会收到通知。',
    reasonKind: 'completed',
  })
  assert.equal(n.kind, 'completed')
  assert.equal(n.heading, '帮我写一个通知插件 · 已完成')
  assert.equal(n.preview, '插件已经创建好并安装完成，本轮结束后你应当会收到通知。')
  assert.ok(n.xml.includes('帮我写一个通知插件 · 已完成'))
  assert.ok(n.xml.includes('插件已经创建好并安装完成'))
  assert.equal(n.appId, 'com.deepseek.dsh')
})

test('buildNotification falls back to empty-session title and body', () => {
  const cfg = normalizeConfig({})
  const n = buildNotification(cfg, { reasonKind: 'completed' })
  assert.equal(n.sessionTitle, '新对话')
  assert.equal(n.heading, '新对话 · 已完成')
  assert.equal(n.preview, '回复已生成，点击查看详情')
})

test('buildNotification truncates preview, supports English and error messages', () => {
  const cfg = normalizeConfig({ locale: 'en', previewLength: 12 })
  const n = buildNotification(cfg, {
    sessionTitle: 'A very long session title that should be clipped with an ellipsis somewhere',
    previewText: 'This is a fairly long final answer that needs clipping',
    reasonKind: 'error',
    errorMessage: 'Request timed out after 60s',
  })
  assert.equal(n.kind, 'error')
  assert.equal(n.preview, 'Error: Reque…')
  assert.ok(n.sessionTitle.endsWith('…'))
  assert.ok(n.heading.endsWith(' · Error'))
  assert.equal(n.appId, 'com.deepseek.dsh')
})

test('buildNotification omits preview line when preview is disabled', () => {
  const cfg = normalizeConfig({ preview: false, sound: false })
  const n = buildNotification(cfg, { sessionTitle: 'T', previewText: 'reply', reasonKind: 'completed' })
  assert.equal(n.preview, '')
  assert.ok(!n.xml.includes('<text>reply</text>'))
  assert.ok(n.xml.includes('<audio silent="true"/>'))
})

test('session event folding tracks title, prompt, reply, and reason', () => {
  const state = createState()
  foldEvent(state, { seq: 1, type: 'session/title', data: { title: '标题 A' } })
  foldEvent(state, { seq: 2, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '早先的注入上下文' }], source: { kind: 'plugin', plugin: 'x' } } })
  foldEvent(state, { seq: 3, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '真正的第一个问题' }], source: { kind: 'user' } } })
  foldEvent(state, { seq: 4, type: 'turn/start', data: { turn: 1 } })
  foldEvent(state, { seq: 5, type: 'assistant/message', data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '中间回复' }] } } })
  foldEvent(state, { seq: 6, type: 'assistant/message', data: { turn: 1, step: 2, message: { role: 'assistant', content: [{ type: 'text', text: '最终回复  ' }] } } })
  foldEvent(state, { seq: 7, type: 'turn/end', data: { turn: 1, reason: { kind: 'error', error: { message: 'boom' } } } })
  assert.equal(state.title, '标题 A')
  assert.equal(state.firstPrompt, '真正的第一个问题')
  assert.equal(state.previewText, '最终回复')
  assert.equal(state.lastReasonKind, 'error')
  assert.equal(state.lastEndSeq, 7)
  assert.equal(state.lastTurn, 1)
  assert.equal(state.errorMessage, 'boom')
})

test('turn/start clears the previous turn preview and error message', () => {
  const state = createState()
  foldEvent(state, { seq: 1, type: 'turn/start', data: { turn: 1 } })
  foldEvent(state, { seq: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'old' }] } } })
  foldEvent(state, { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'error', error: { message: 'old err' } } } })
  foldEvent(state, { seq: 4, type: 'turn/start', data: { turn: 2 } })
  assert.equal(state.previewText, '')
  assert.equal(state.errorMessage, '')
  assert.equal(state.lastEndSeq, 3)
})

test('foldSessionEvents rebuilds state from a persisted log', () => {
  const state = foldSessionEvents([
    { seq: 1, type: 'session/title', data: { title: '恢复的会话' } },
    { seq: 2, type: 'user/message', data: { content: '旧问题', source: { kind: 'user' } } },
    { seq: 3, type: 'turn/start', data: { turn: 1 } },
    { seq: 4, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '旧回复' }] } } },
    { seq: 5, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    null,
    { type: 'unknown/type' },
  ])
  assert.equal(state.title, '恢复的会话')
  assert.equal(state.lastReasonKind, 'completed')
  assert.equal(state.lastEndSeq, 5)
})

test('promptTitle collapses whitespace and truncates', () => {
  assert.equal(promptTitle('  第一行\n\n第二行  '), '第一行 第二行')
  assert.equal(promptTitle('abcdef', 3), 'abc…')
  assert.equal(promptTitle(''), '')
})
