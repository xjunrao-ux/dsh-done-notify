/**
 * Windows toast delivery. Spawns Windows PowerShell 5.1 with the bundled
 * toast.ps1 so the host process never loads WinRT directly and a toast failure
 * can only affect this plugin, not the conversation.
 */
import { execFile } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_TIMEOUT_MS = 12000
const DEFAULT_SCRIPT = fileURLToPath(new URL('./toast.ps1', import.meta.url))

function powershellPath() {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR
  if (systemRoot) return path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return 'powershell.exe'
}

/** Encode `{ appId, xml }` as base64 UTF-8 JSON for the PowerShell payload argument. */
export function encodeToastPayload(payload) {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')
}

/**
 * Show one Windows toast notification.
 * Resolves with the script's stdout on success; rejects on timeout, non-zero
 * exit, or non-Windows platforms.
 * @param {{ appId: string, xml: string, timeoutMs?: number, scriptPath?: string }} options
 */
export function showToast({ appId, xml, timeoutMs = DEFAULT_TIMEOUT_MS, scriptPath = DEFAULT_SCRIPT } = {}) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      reject(new Error('Windows toast notifications are only supported on win32'))
      return
    }
    if (typeof xml !== 'string' || !xml.trim()) {
      reject(new Error('toast xml is empty'))
      return
    }
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-PayloadBase64',
      encodeToastPayload({ appId: appId || '', xml }),
    ]
    execFile(
      powershellPath(),
      args,
      { windowsHide: true, timeout: timeoutMs, encoding: 'utf8', maxBuffer: 256 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || '').trim() || error.message
          const wrapped = new Error(`toast delivery failed: ${detail}`)
          wrapped.cause = error
          reject(wrapped)
          return
        }
        resolve(String(stdout || '').trim())
      },
    )
  })
}
