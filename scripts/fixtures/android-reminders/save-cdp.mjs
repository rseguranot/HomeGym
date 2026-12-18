import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const appId = 'com.rseguranot.homegym'
const pageUrl = 'https://localhost/'

// Se ejecuta dentro de la WebView del fixture. El resultado solo contiene
// estados, geometría y medidas de desplazamiento del diálogo.
export function inspectSaveButton(reveal, focus = false) {
  const dialogs = document.querySelectorAll('dialog[open][aria-label="Mis recordatorios"]')
  if (dialogs.length !== 1) return { state: 'dialog', count: dialogs.length }
  const dialog = dialogs[0]
  const buttons = [...dialog.querySelectorAll('button')].filter(button =>
    button.textContent.replace(/\s+/g, ' ').trim() === 'Guardar avisos' && button.type === 'submit' &&
    button.form && dialog.contains(button.form))
  if (buttons.length !== 1) return { state: 'button', count: buttons.length }
  const button = buttons[0]
  if (button.matches(':disabled') || button.getAttribute('aria-disabled') === 'true') return { state: 'disabled' }
  if (window.visualViewport && Math.abs(window.visualViewport.scale - 1) > 0.01) return { state: 'zoom' }
  if (reveal) button.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  const bounds = button.getBoundingClientRect()
  const panel = dialog.getBoundingClientRect()
  const left = Math.max(0, bounds.left, panel.left)
  const right = Math.min(window.innerWidth, bounds.right, panel.right)
  const top = Math.max(0, bounds.top, panel.top)
  const bottom = Math.min(window.innerHeight, bounds.bottom, panel.bottom)
  const geometry = {
    bounds: [bounds.left, bounds.top, bounds.right, bounds.bottom].map(Math.round),
    panel: [panel.left, panel.top, panel.right, panel.bottom].map(Math.round),
    scroll: [dialog.scrollTop, dialog.clientHeight, dialog.scrollHeight].map(Math.round),
  }
  if (right - left < 8 || bottom - top < 8) return { state: 'out-of-view', ...geometry }
  const x = Math.floor((left + right) / 2)
  for (const fraction of [0.5, 0.3, 0.7]) {
    const y = Math.floor(top + (bottom - top) * fraction)
    if (button.contains(document.elementFromPoint(x, y))) {
      if (focus && document.activeElement !== button) button.focus({ preventScroll: true })
      return { state: 'ready', x, y, focused: document.activeElement === button, ...geometry }
    }
  }
  return { state: 'occluded', ...geometry }
}

export async function inspectBackgroundPreference(field) {
  const dialogs = [...document.querySelectorAll('dialog[open][aria-label="Mis recordatorios"]')]
  const boxes = dialogs.length === 1 ? [...dialogs[0].querySelectorAll('input[type="checkbox"]')].filter(input =>
    [...input.labels].some(label => label.textContent.replace(/\s+/g, ' ').trim() === 'Avisos con la app cerrada')) : []
  let stored = null
  if (field === 'saved' && dialogs.length === 0) {
    try {
      const bridge = window.Capacitor
      if (typeof bridge?.nativePromise === 'function') {
        // Omitir initial mantiene la lectura sin migraciones ni escrituras.
        const result = await bridge.nativePromise('AndroidReminderPreferences', 'get', { profileId: 'ana' })
        const preference = typeof result?.value === 'string' ? JSON.parse(result.value) : null
        if (preference && typeof preference === 'object' && !Array.isArray(preference) &&
            (preference.background === undefined || typeof preference.background === 'boolean')) {
          stored = preference.background === true
        }
      }
    } catch { /* La sonda solo devuelve estados seguros. */ }
  }
  return { dialogs: dialogs.length, checked: boxes.length === 1 ? boxes[0].checked : null, stored }
}

export function checkBackgroundPreference(probe, field, expected) {
  if (field === 'checkbox') {
    assert(probe.dialogs === 1 && typeof probe.checked === 'boolean',
      'CDP no identificó la casilla única dentro de Mis recordatorios.')
    assert(probe.checked === expected, 'La casilla HTML no está en el estado esperado.')
  } else {
    assert(probe.dialogs === 0, 'Mis recordatorios sigue abierto después de guardar.')
    assert(typeof probe.stored === 'boolean', 'El puente nativo no devolvió una preferencia guardada legible.')
    assert(probe.stored === expected, 'La preferencia guardada difiere del estado esperado.')
  }
}

async function verifyBackground(command, field, expected) {
  const { result, exceptionDetails } = await command('Runtime.evaluate', {
    expression: '(' + inspectBackgroundPreference.toString() + ')(' + JSON.stringify(field) + ')',
    awaitPromise: true,
    returnByValue: true,
  })
  assert(!exceptionDetails && result?.type === 'object' && result.value,
    'Falló la lectura CDP del estado de avisos.')
  checkBackgroundPreference(result.value, field, expected)
  console.log('Avisos nativos (CDP): ' + field + '=' + expected)
}

export async function activateSaveButton(command, report = console.log) {
  const inspect = async (reveal, focus) => {
    const { result, exceptionDetails } = await command('Runtime.evaluate', {
      expression: '(' + inspectSaveButton.toString() + ')(' + reveal + ',' + focus + ')',
      returnByValue: true,
    })
    assert(!exceptionDetails && result?.type === 'object' && result.value, 'Falló la sonda del diálogo de avisos.')
    return result.value
  }
  const before = await inspect(false, false)
  const reveal = ['occluded', 'out-of-view'].includes(before.state)
  const current = await inspect(reveal, true)
  report('Geometría de Guardar avisos (CDP): ' + JSON.stringify({ before, current }))
  assert(current.state === 'ready' && Number.isSafeInteger(current.x) && Number.isSafeInteger(current.y),
    'CDP no encontró un punto visible y único para Guardar avisos.')
  assert(current.focused === true, 'CDP no confirmó el foco de Guardar avisos.')
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
  await command('Input.dispatchKeyEvent', { type: 'keyDown', ...enter, text: '\r', unmodifiedText: '\r' })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
}

function waitForSocket(socket) {
  return new Promise((resolve, reject) => {
    const deadline = setTimeout(() => finish(new Error('Expiró la conexión CDP del fixture.')), 5000)
    const opened = () => finish()
    const failed = () => finish(new Error('No se pudo conectar a la WebView del fixture.'))
    function finish(error) {
      clearTimeout(deadline)
      socket.removeEventListener('open', opened)
      socket.removeEventListener('error', failed)
      socket.removeEventListener('close', failed)
      if (error) reject(error)
      else resolve()
    }
    socket.addEventListener('open', opened)
    socket.addEventListener('error', failed)
    socket.addEventListener('close', failed)
  })
}

function cdpCommand(socket) {
  let nextId = 0
  return (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId
    const deadline = setTimeout(() => finish(new Error('Expiró el comando CDP ' + method + '.')), 5000)
    function finish(error, result) {
      clearTimeout(deadline)
      socket.removeEventListener('message', receive)
      socket.removeEventListener('error', failed)
      socket.removeEventListener('close', failed)
      if (error) reject(error)
      else resolve(result)
    }
    const failed = () => finish(new Error('Se cerró el canal CDP del fixture.'))
    function receive(event) {
      let message
      try { message = JSON.parse(event.data) } catch { return }
      if (message.id !== id) return
      finish(message.error ? new Error('Falló el comando CDP ' + method + '.') : null, message.result)
    }
    socket.addEventListener('message', receive)
    socket.addEventListener('error', failed)
    socket.addEventListener('close', failed)
    try { socket.send(JSON.stringify({ id, method, params })) } catch { failed() }
  })
}

export async function withFixtureWebView(adb, serial, use) {
  assert(adb && /^emulator-\d+$/.test(serial ?? ''), 'Se requiere un AVD de ensayo.')
  const device = args => execFileSync(adb, ['-s', serial, ...args], {
    encoding: 'utf8', timeout: 7000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
  assert.equal(device(['shell', 'getprop', 'ro.kernel.qemu']), '1')
  assert.equal(device(['shell', 'getprop', 'ro.build.version.sdk']), '36')
  const activities = device(['shell', 'dumpsys', 'activity', 'activities'])
  const top = activities.match(/^\s*topResumedActivity\s*[:=][^\r\n]*\bu(\d+)\s+([\w.]+)\//m) ??
    activities.match(/^\s*mResumedActivity\s*[:=][^\r\n]*\bu(\d+)\s+([\w.]+)\//m)
  assert(top?.[1] === '0' && top[2] === appId, 'HomeGym debe estar en primer plano antes de usar CDP.')
  const pid = device(['shell', 'pidof', '-s', appId])
  assert(/^\d{1,10}$/.test(pid), 'No se pudo identificar el proceso del fixture.')
  const allocated = device(['forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid])
  const port = Number(allocated)
  assert(/^\d{1,5}$/.test(allocated) && port > 0 && port < 65536, 'ADB no asignó un puerto de ensayo.')
  let socket
  try {
    const origin = '127.0.0.1:' + port
    const response = await fetch('http://' + origin + '/json/list', {
      signal: AbortSignal.timeout(5000), redirect: 'error',
    })
    assert(response.ok, 'La WebView posterior no expone CDP para el fixture.')
    const pages = (await response.json()).filter(page => page.type === 'page' && page.url === pageUrl)
    assert(pages.length === 1 && typeof pages[0].webSocketDebuggerUrl === 'string', 'CDP no identificó una única página local de HomeGym.')
    const endpoint = new URL(pages[0].webSocketDebuggerUrl)
    assert(/^\/devtools\/page\/[\w.-]+$/.test(endpoint.pathname), 'CDP devolvió un destino inesperado.')
    socket = new WebSocket('ws://' + origin + endpoint.pathname)
    await waitForSocket(socket)
    return await use(cdpCommand(socket))
  } finally {
    try { socket?.close() } finally { device(['forward', '--remove', 'tcp:' + port]) }
  }
}

async function run(adb, serial, action = 'save', expectation) {
  assert((action === 'save' && expectation === undefined) ||
    (['checkbox', 'saved'].includes(action) && ['on', 'off'].includes(expectation)),
  'Se requiere una acción CDP de ensayo válida.')
  await withFixtureWebView(adb, serial, command => action === 'save'
    ? activateSaveButton(command)
    : verifyBackground(command, action, expectation === 'on'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await run(...process.argv.slice(2))
  } catch (error) {
    // execFileSync puede adjuntar stdout/stderr y URL o rutas del host.
    console.error(error instanceof assert.AssertionError ? error.message : 'Falló el canal CDP local del fixture.')
    process.exitCode = 1
  }
}
