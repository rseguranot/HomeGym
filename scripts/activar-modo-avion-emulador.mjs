import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { JSDOM } from 'jsdom'

const settingsPackage = 'com.android.settings'
const airplaneLabel = /^(?:Airplane mode|Modo avi[oó]n)$/iu
const airplaneRowId = /(?:^|[:/])(?:toggle_airplane|airplane_mode)$/u
const switchClass = /(?:^|\.)(?:Switch|SwitchCompat|CheckBox|CheckedTextView)$/u
const switchId = /(?:^|[:/])(?:switch_widget|switchWidget|switch|checkbox)$/u
const labelOf = node => ['text', 'content-desc'].map(key =>
  (node.getAttribute(key) ?? '').replace(/\s+/gu, ' ').trim())
const isSettings = node => node?.getAttribute('package') === settingsPackage
const enabled = node => node.getAttribute('enabled') === 'true'
const clickable = node => node.getAttribute('clickable') === 'true'
const isSwitch = node => node.getAttribute('checkable') === 'true' &&
  (switchClass.test(node.getAttribute('class') ?? '') || switchId.test(node.getAttribute('resource-id') ?? ''))

function rectangle(node) {
  const match = /^\[(\d{1,4}),(\d{1,4})\]\[(\d{1,4}),(\d{1,4})\]$/u.exec(node.getAttribute('bounds') ?? '')
  if (!match) return
  const [left, top, right, bottom] = match.slice(1).map(Number)
  if (left >= right || top >= bottom) return
  return { left, top, right, bottom }
}

function encloses(outer, inner) {
  return outer && inner && outer.left <= inner.left && outer.top <= inner.top &&
    outer.right >= inner.right && outer.bottom >= inner.bottom
}

function findRow(label) {
  for (let row = label; isSettings(row); row = row.parentElement) {
    if (row.getAttribute('scrollable') === 'true') break
    if (enabled(row) && clickable(row) && encloses(rectangle(row), rectangle(label))) return row
  }
}

/** Solo devuelve coordenadas de un interruptor asociado al rótulo exacto de Ajustes. */
export function findAirplaneModeTarget(xml) {
  const { window } = new JSDOM(xml, { contentType: 'text/xml' })
  try {
    if (window.document.documentElement.tagName !== 'hierarchy') throw new Error('Captura de Ajustes inválida.')
    const targets = new Map()
    for (const label of window.document.querySelectorAll('node')) {
      if (!isSettings(label) || !enabled(label) || !labelOf(label).some(value => airplaneLabel.test(value))) continue
      const row = findRow(label)
      if (!row) continue
      // Algunos proveedores exponen el interruptor separado del título.
      const switches = [row, ...row.querySelectorAll('node')].filter(node => isSettings(node) && isSwitch(node))
      if (switches.length > 1) throw new Error('La fila de modo avión contiene varios interruptores.')
      const control = switches[0]
      if (!control && !airplaneRowId.test(row.getAttribute('resource-id') ?? '')) continue
      if (control && !enabled(control)) continue
      const state = control?.getAttribute('checked')
      if (control && state !== 'true' && state !== 'false') continue
      const target = control && clickable(control) && rectangle(control) ? control : row
      const bounds = target && rectangle(target)
      if (!bounds || !encloses(rectangle(row), bounds)) continue
      const x = Math.floor((bounds.left + bounds.right) / 2)
      const y = Math.floor((bounds.top + bounds.bottom) / 2)
      targets.set(x + ':' + y, { x, y, checked: state === 'true' })
    }
    if (targets.size > 1) throw new Error('Ajustes muestra más de un control de modo avión.')
    return targets.values().next().value
  } finally {
    window.close()
  }
}

export function hasNoDefaultNetwork(dump) {
  const lines = [...dump.matchAll(/^[ \t]*Active default network:[ \t]*([^\r\n]*)/gmu)]
  return lines.length === 1 && lines[0][1].trim() === 'none'
}

async function waitFor(check, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  do {
    const value = check()
    if (value) return value
    if (Date.now() >= deadline) return
    await pause(Math.min(350, Math.max(0, deadline - Date.now())))
  } while (Date.now() < deadline)
}

/** Recibe un cliente ADB ya vinculado al serial. No modifica permisos ni la base de ajustes. */
export async function activateAirplaneMode(device) {
  const getProp = name => device(['shell', 'getprop', name])
  if (getProp('ro.kernel.qemu') !== '1' || getProp('sys.boot_completed') !== '1' ||
      getProp('ro.build.version.sdk') !== '24') throw new Error('Se requiere un emulador API 24 ya iniciado.')

  const globalMode = () => {
    const value = device(['shell', 'settings', 'get', 'global', 'airplane_mode_on'])
    if (value !== '0' && value !== '1') throw new Error('No se pudo determinar el modo avión global.')
    return value
  }
  const offline = () => hasNoDefaultNetwork(device(['shell', 'dumpsys', 'connectivity']))
  const dump = '/data/local/tmp/homegym-airplane-' + randomUUID() + '.xml'
  let openedSettings = false
  try {
    if (globalMode() === '1') {
      if (!offline()) throw new Error('Modo avión global activo, pero no se confirmó la ausencia de una red predeterminada.')
    } else {
      openedSettings = true
      const started = device(['shell', 'am', 'start', '-W', '-a', 'android.settings.AIRPLANE_MODE_SETTINGS', '-p', settingsPackage])
      if (!/^Status:\s*ok\s*$/mu.test(started)) throw new Error('Android no pudo abrir los ajustes de modo avión.')
      const target = await waitFor(() => {
        let xml
        try {
          // No volver a leer una captura vieja si uiautomator no logró escribir la nueva.
          device(['shell', 'rm', '-f', dump])
          device(['shell', 'uiautomator', 'dump', dump])
          xml = device(['exec-out', 'cat', dump])
        } catch {
          return
        }
        return findAirplaneModeTarget(xml)
      }, 25000)
      if (!target) throw new Error('No se encontró un interruptor inequívoco de modo avión en Ajustes.')
      if (globalMode() === '0') {
        if (target.checked) throw new Error('El interruptor está activo pero el valor global sigue apagado.')
        device(['shell', 'input', 'tap', String(target.x), String(target.y)])
      }
      // Pulsar una sola vez. Si Android no aplica el cambio, el ensayo se detiene.
      if (!await waitFor(() => globalMode() === '1' && offline(), 20000)) {
        throw new Error('Android no confirmó modo avión activo sin red predeterminada.')
      }
    }
    device(['shell', 'input', 'keyevent', 'KEYCODE_HOME'])
    if (globalMode() !== '1' || !offline()) throw new Error('El estado sin conexión no se conservó al volver al launcher.')
  } finally {
    if (openedSettings) {
      try { device(['shell', 'rm', '-f', dump]) }
      catch { console.warn('No se pudo retirar la captura temporal de Ajustes.') }
    }
  }
}

async function main() {
  const { values } = parseArgs({ options: { serial: { type: 'string' }, adb: { type: 'string' } } })
  if (!/^emulator-\d+$/u.test(values.serial ?? '')) throw new Error('Indica --serial emulator-N.')
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT
  if (!values.adb && !sdk) throw new Error('Configura ANDROID_HOME o indica --adb.')
  const adb = values.adb ?? join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
  await activateAirplaneMode(args => {
    const result = spawnSync(adb, ['-s', values.serial, ...args], { encoding: 'utf8', timeout: 10000, windowsHide: true })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error('Falló ADB al ejecutar ' + args[0] + ' (' + result.status + ').')
    return result.stdout.trim()
  })
  console.log('API 24: modo avión activo, sin red predeterminada y con el launcher abierto.')
}

if (import.meta.main) await main()
