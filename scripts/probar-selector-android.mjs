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
const apkAnterior = realpathSync(values.anterior)
const apkActual = realpathSync(values.actual)
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT
assert(sdk || values.adb && values.aapt, 'Configura ANDROID_HOME o las rutas de adb y aapt.')
const extension = process.platform === 'win32' ? '.exe' : ''
const adb = values.adb ?? join(sdk, 'platform-tools', 'adb' + extension)
const aapt = values.aapt ?? join(sdk, 'build-tools', '35.0.0', 'aapt' + extension)
const appId = 'com.rseguranot.homegym'
const documentPackage = /^(?:com\.android|com\.google\.android)\.documentsui$/
const id = randomUUID()
const filename = 'HG-' + id.slice(0, 8) + '.apk'
const download = '/sdcard/Download/' + filename
const dump = '/data/local/tmp/homegym-selector-' + id + '.xml'

function run(program, args, timeout = 20000) {
  const result = spawnSync(program, args, { encoding: 'utf8', timeout, windowsHide: true })
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'Falló ' + args[0] + ' (' + result.status + '). ' + result.stderr.trim())
  return result.stdout.trim()
}
const device = (args, timeout) => run(adb, ['-s', values.serial, ...args], timeout)

function release(apk) {
  const info = run(aapt, ['dump', 'badging', apk])
  const fields = /^package: name='([^']+)' versionCode='(\d+)' versionName='([0-9]+\.[0-9]+\.[0-9]+)'/m.exec(info)
  assert.equal(fields?.[1], appId, 'Se requiere una APK de distribución de HomeGym.')
  assert.doesNotMatch(info, /^application-debuggable/m)
  return { code: Number(fields[2]), version: fields[3] }
}

function installedCode() {
  const info = device(['shell', 'dumpsys', 'package', appId])
  return Number(/^\s*versionCode=(\d+)\b/m.exec(info)?.[1])
}

function capture() {
  device(['shell', 'uiautomator', 'dump', dump])
  const dom = new JSDOM(device(['exec-out', 'cat', dump]), { contentType: 'text/xml' })
  try {
    return Array.from(dom.window.document.querySelectorAll('node'), node => ({
      pkg: node.getAttribute('package'),
      labels: ['text', 'content-desc'].map(attr => (node.getAttribute(attr) ?? '').replace(/\s+/g, ' ').trim()),
      bounds: node.getAttribute('bounds'),
      enabled: node.getAttribute('enabled') === 'true',
    }))
  } finally {
    dom.window.close()
  }
}

const isApp = node => node.pkg === appId
const isPicker = node => documentPackage.test(node.pkg ?? '')
const labelMatches = (node, pattern) => node.labels.some(text => pattern.test(text))
const appLabel = pattern => node => isApp(node) && labelMatches(node, pattern)
const pickerLabel = pattern => node => isPicker(node) && labelMatches(node, pattern)

async function find(description, predicate) {
  for (let attempt = 0; attempt < 7; attempt++) {
    try {
      const node = capture().find(predicate)
      if (node) return node
    } catch (error) {
      if (attempt === 6) throw new Error('No se pudo leer ' + description + '.', { cause: error })
    }
    await wait(350)
  }
  throw new Error('Android no mostró ' + description + '.')
}

function tap(node) {
  assert(node.enabled, 'El control está deshabilitado.')
  const bounds = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(node.bounds ?? '')
  assert(bounds, 'El control no tiene coordenadas visibles.')
  const [left, top, right, bottom] = bounds.slice(1).map(Number)
  assert(left < right && top < bottom)
  device(['shell', 'input', 'tap', String(Math.floor((left + right) / 2)), String(Math.floor((top + bottom) / 2))])
}

const verifyButton = appLabel(/^Verificar APK descargada$/i)
const installButton = appLabel(/^Instalar actualización$/i)

async function openSelector() {
  tap(await find('Verificar APK descargada', verifyButton))
  await find('selector del sistema', isPicker)
}

const anterior = release(apkAnterior)
const actual = release(apkActual)
assert(actual.code > anterior.code)
assert.equal(device(['shell', 'getprop', 'ro.kernel.qemu']), '1')
assert.equal(device(['shell', 'getprop', 'sys.boot_completed']), '1')
assert.equal(installedCode(), anterior.code, 'La APK anterior debe estar instalada antes de abrir el selector.')

let staged = false
try {
  tap(await find('Inicio del plan ficticio', appLabel(/^Inicio$/i)))
  await find('anuncio de la versión posterior', node =>
    isApp(node) && node.labels.includes('Descargar HomeGym ' + actual.version))

  await openSelector()
  device(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
  await find('cancelación del selector', appLabel(/^Selección cancelada\.$/i))
  assert(!capture().some(installButton), 'La cancelación habilitó el instalador.')
  assert.equal(installedCode(), anterior.code)

  staged = true
  device(['push', apkActual, download], 90000)
  await openSelector()
  const downloads = pickerLabel(/^(Downloads|Descargas)$/i)
  const candidate = node => isPicker(node) && node.labels.includes(filename)
  const drawer = pickerLabel(/^(Show roots|Open (?:navigation drawer|drawer|from)|Mostrar raíces|Abrir (?:desde|menú de navegación))$/i)
  const initial = await find('archivo o navegación del selector', node =>
    candidate(node) || (downloads(node) && node.enabled) || drawer(node))
  if (!candidate(initial)) {
    if (!downloads(initial)) tap(initial)
    tap(downloads(initial) ? initial : await find('raíz Descargas', downloads))
  }
  tap(await find('la APK exacta en Descargas', candidate))
  await find('confirmación de APK verificada', appLabel(/^APK verificada\./i))
  await find('botón habilitado para instalar', node => node.enabled && installButton(node))
  assert.equal(installedCode(), anterior.code, 'La verificación cambió la versión instalada.')
  console.log('Selector real: cancelación y validación de ' + actual.version + ' correctas. Sigue instalada ' + anterior.version + '.')
} finally {
  try {
    device(['shell', 'rm', '-f', dump, ...(staged ? [download] : [])])
  } catch {
    console.warn('No se pudieron retirar los archivos temporales del emulador.')
  }
}
