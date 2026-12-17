import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { JSDOM } from 'jsdom'

const { values } = parseArgs({ options: {
  serial: { type: 'string' },
  anterior: { type: 'string' },
  actual: { type: 'string' },
  adb: { type: 'string' },
  aapt: { type: 'string' },
} })
assert.match(values.serial ?? '', /^emulator-\d+$/)
assert(values.anterior && values.actual, 'Indica --anterior y --actual con las APK Release de ensayo.')
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT
assert(sdk || values.adb && values.aapt, 'Configura ANDROID_HOME o las rutas de adb y aapt.')
const extension = process.platform === 'win32' ? '.exe' : ''
const adb = values.adb ?? join(sdk, 'platform-tools', 'adb' + extension)
const aapt = values.aapt ?? join(sdk, 'build-tools', '35.0.0', 'aapt' + extension)
const appId = 'com.rseguranot.homegym'
const dump = '/data/local/tmp/homegym-installer-' + randomUUID() + '.xml'
const installer = /^(?:com\.android|com\.google\.android)\.(?:packageinstaller|permissioncontroller)$/

function run(program, args, timeout = 20000) {
  const result = spawnSync(program, args, { encoding: 'utf8', timeout, windowsHide: true })
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'Falló ' + args[0] + ' (' + result.status + '). ' + result.stderr.trim())
  return result.stdout.trim()
}
const device = args => run(adb, ['-s', values.serial, ...args])

function release(apk) {
  const info = run(aapt, ['dump', 'badging', realpathSync(apk)])
  const fields = /^package: name='([^']+)' versionCode='(\d+)' versionName='([0-9]+\.[0-9]+\.[0-9]+)'/m.exec(info)
  assert.equal(fields?.[1], appId, 'Se requiere una APK de distribución de HomeGym.')
  assert.doesNotMatch(info, /^application-debuggable/m)
  return { code: Number(fields[2]), version: fields[3] }
}

function installed() {
  const info = device(['shell', 'dumpsys', 'package', appId])
  return {
    code: Number(/^\s*versionCode=(\d+)\b/m.exec(info)?.[1]),
    version: /^\s*versionName=([^\r\n]+)$/m.exec(info)?.[1].trim(),
  }
}

function foreground() {
  const info = device(['shell', 'dumpsys', 'activity', 'activities'])
  const lines = info.split(/\r?\n/)
  const resumed = lines.find(line => /\btopResumedActivity\s*[=:]/.test(line)) ??
    lines.find(line => /\bmResumedActivity\s*[=:]/.test(line))
  return /\bu\d+\s+([A-Za-z0-9_.]+)\//.exec(resumed ?? '')?.[1]
}

function capture() {
  device(['shell', 'uiautomator', 'dump', dump])
  const dom = new JSDOM(device(['exec-out', 'cat', dump]), { contentType: 'text/xml' })
  try {
    return Array.from(dom.window.document.querySelectorAll('node'), node => ({
      pkg: node.getAttribute('package'),
      labels: ['text', 'content-desc'].map(attr => (node.getAttribute(attr) ?? '').replace(/\s+/g, ' ').trim()),
      id: node.getAttribute('resource-id') ?? '',
      bounds: node.getAttribute('bounds'),
      enabled: node.getAttribute('enabled') === 'true',
      checkable: node.getAttribute('checkable') === 'true',
      checked: node.getAttribute('checked') === 'true',
    }))
  } finally {
    dom.window.close()
  }
}

async function find(description, read, attempts = 10) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const value = read()
      if (value) return value
    } catch (error) {
      if (attempt === attempts - 1) throw new Error('No se pudo leer ' + description + '.', { cause: error })
    }
    await wait(400)
  }
  throw new Error('Android no mostró ' + description + '.')
}

const labels = (node, pattern) => node.labels.some(label => pattern.test(label))
const appLabel = pattern => node => node.pkg === appId && labels(node, pattern)
const install = node => node.enabled && appLabel(/^Instalar actualización$/i)(node)
const settingSwitch = node => node.pkg === 'com.android.settings' && node.checkable && node.enabled &&
  /(?:^|[:/])(?:switch_widget|switchWidget|switch_bar|switchWidgetView|switch)$/i.test(node.id)
const bounds = node => /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(node.bounds ?? '')

function tap(node) {
  assert(node.enabled, 'El control está deshabilitado.')
  const match = bounds(node)
  assert(match, 'El control no tiene coordenadas visibles.')
  const [left, top, right, bottom] = match.slice(1).map(Number)
  assert(left < right && top < bottom)
  device(['shell', 'input', 'tap', String(Math.floor((left + right) / 2)), String(Math.floor((top + bottom) / 2))])
}

const anterior = release(values.anterior)
const actual = release(values.actual)
assert(actual.code > anterior.code)
assert.equal(device(['shell', 'getprop', 'ro.kernel.qemu']), '1')
assert.equal(device(['shell', 'getprop', 'sys.boot_completed']), '1')
assert(Number(device(['shell', 'getprop', 'ro.build.version.sdk'])) >= 26, 'El ensayo de permiso por fuente requiere Android 8 o posterior.')
assert.deepEqual(installed(), anterior, 'Debe seguir instalada la versión anterior.')

try {
  await find('confirmación del selector', () => capture().find(appLabel(/^APK verificada\./i)))
  tap(await find('botón de instalación habilitado', () => capture().find(install)))
  await find('aviso de permiso requerido', () =>
    capture().find(appLabel(/^Autoriza a HomeGym a instalar aplicaciones desde esta fuente en Ajustes de Android\./i)))
  assert.equal(foreground(), appId, 'HomeGym dejó el primer plano sin que el arnés abriera Ajustes.')
  assert.deepEqual(installed(), anterior, 'Cambió la versión sin permiso.')
  assert(capture().some(install), 'El permiso requerido invalidó la verificación y el ticket.')
  assert.equal(foreground(), appId, 'Se abrió otra pantalla después del aviso de permiso.')

  // Acción del arnés equivalente a navegar a esta pantalla en Ajustes.
  // El permiso cambia únicamente al pulsar el interruptor del sistema.
  device(['shell', 'am', 'start', '-W', '-a', 'android.settings.MANAGE_UNKNOWN_APP_SOURCES', '-d', 'package:' + appId])
  await find('pantalla del permiso de la fuente HomeGym', () => {
    const screen = capture()
    return screen.some(node => node.pkg === 'com.android.settings' && labels(node, /^HomeGym$/i)) &&
      screen.some(node => node.pkg === 'com.android.settings' && labels(node,
        /^(Install unknown apps|Allow from this source|Instalar (?:apps|aplicaciones) desconocidas|Permitir desde esta fuente)$/i))
  })
  const toggle = await find('interruptor de instalación de esta fuente', () => capture().find(settingSwitch))
  assert(!toggle.checked, 'El interruptor debía estar apagado inicialmente.')
  tap(toggle)
  await find('permiso activado por Ajustes', () => capture().some(node => settingSwitch(node) && node.checked))
  device(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
  await find('vuelta a HomeGym sin reiniciar la app', () => foreground() === appId)
  tap(await find('reintento con la misma verificación', () => capture().find(install)))

  await find('confirmación del instalador del sistema', () => installer.test(foreground() ?? ''))
  const confirm = await find('confirmación de actualización de HomeGym', () => {
    const nodes = capture().filter(node => installer.test(node.pkg ?? ''))
    if (!nodes.some(node => labels(node, /\bHomeGym\b/i)) ||
        !nodes.some(node => labels(node, /\b(updat(?:e|ing)|actualizaci[oó]n|actualizar)\b/i))) return null
    return nodes.find(node => node.enabled && labels(node, /^(Install|Update|Instalar|Actualizar)$/i))
  })
  assert.deepEqual(installed(), anterior, 'La versión cambió antes de confirmar en el instalador.')
  tap(confirm)
  await find('instalación de la versión posterior', () => {
    const found = installed()
    return found.code === actual.code && found.version === actual.version
  }, 30)
  console.log('Instalador Android: permiso requerido, ajuste explícito, reintento y actualización a ' + actual.version + '.')
} finally {
  try {
    device(['shell', 'rm', '-f', dump])
  } catch {
    console.warn('No se pudo retirar la captura temporal del emulador.')
  }
}
