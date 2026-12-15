/**
 * Manual smoke test: sends one real Windows toast using the bundled notifier.
 * Usage (from the project root): node test/toast-smoke.mjs
 */
import { buildNotification, normalizeConfig } from '../lib/format.js'
import { showToast } from '../lib/notify.js'

const cfg = normalizeConfig({ title: 'DeepSeek Harness' })
const info = buildNotification(cfg, {
  sessionTitle: '通知自检',
  previewText: '对话完成通知插件已就绪，系统通知通道工作正常。',
  reasonKind: 'completed',
})

try {
  await showToast({ appId: info.appId, xml: info.xml })
  console.log(`toast sent: heading=${info.heading}`)
} catch (error) {
  console.error(`toast failed: ${error.message}`)
  process.exitCode = 1
}
