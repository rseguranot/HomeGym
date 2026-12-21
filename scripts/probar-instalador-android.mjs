import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { JSDOM } from 'jsdom'
import { offlineRetryLabel } from './fixtures/android-selector/manifest.mjs'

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
const device = (args, timeout) => run(adb, ['-s', values.serial, ...args], timeout)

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

function foregroundActivity() {
  const info = device(['shell', 'dumpsys', 'activity', 'activities'], 4000)
  const match = /^\s*topResumedActivity\s*[=:][^\r\n]*\bu\d+\s+([A-Za-z0-9_.]+)\/([A-Za-z0-9_.$]+)/m.exec(info) ??
    /^\s*mResumedActivity\s*[=:][^\r\n]*\bu\d+\s+([A-Za-z0-9_.]+)\/([A-Za-z0-9_.$]+)/m.exec(info)
  return match ? { package: match[1], class: match[2], state: 'resumed' } : { state: 'unreported' }
}
const foreground = () => foregroundActivity().package

function capture(timeout) {
  const result = device(['shell', 'uiautomator', 'dump', dump], timeout)
  assert.doesNotMatch(result, /(?:^|\n)\s*ERROR:/i, 'UI Automator no produjo una captura nueva.')
  const dom = new JSDOM(device(['exec-out', 'cat', dump], timeout), { contentType: 'text/xml' })
  try {
    const elements = [...dom.window.document.querySelectorAll('node')]
    const indices = new Map(elements.map((node, index) => [node, index]))
    return elements.map(node => ({
      pkg: node.getAttribute('package'),
      labels: ['text', 'content-desc'].map(attr => (node.getAttribute(attr) ?? '').replace(/\s+/g, ' ').trim()),
      id: node.getAttribute('resource-id') ?? '',
      className: node.getAttribute('class') ?? '',
      parent: indices.get(node.parentElement),
      bounds: node.getAttribute('bounds'),
      enabled: node.getAttribute('enabled') === 'true',
      clickable: node.getAttribute('clickable') === 'true',
      scrollable: node.getAttribute('scrollable') === 'true',
      focused: node.getAttribute('focused') === 'true',
      selected: node.getAttribute('selected') === 'true',
      checkable: node.getAttribute('checkable') === 'true',
      checked: node.getAttribute('checked'),
      stateDescription: node.getAttribute('state-description') ?? '',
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
const bounds = node => /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(node.bounds ?? '')
const settingsPackage = 'com.android.settings'
const sourcePermissionLabel = /^(Allow from this source|Permitir desde esta fuente)$/i
const unknownAppsTitle = /^(Install unknown apps|Instalar (?:apps|aplicaciones) desconocidas)$/i
const switchClass = /(?:^|[.$])(?:Switch|SwitchCompat|SwitchMaterial|CompoundButton)$/i
const switchId = /(?:^|[:/])(?:switch_widget|switchWidget|switch_bar|switchWidgetView|switch)$/i
const isNativeSwitch = node => switchClass.test(node.className) || switchId.test(node.id)
const openAfterInstall = /^(Abrir|Open)$/i
const doneAfterInstall = /^(Listo|Done|Hecho)$/i
const unknownSources = /^(Unknown sources|Orígenes desconocidos|Fuentes desconocidas)$/i
const legacyWarning = /(?:personal data are more vulnerable to attack|tus datos personales son más vulnerables a los ataques)/i

function sameRow(left, right) {
  const a = bounds(left)
  const b = bounds(right)
  if (!a || !b) return false
  const centerA = (Number(a[2]) + Number(a[4])) / 2
  const centerB = (Number(b[2]) + Number(b[4])) / 2
  return (Number(a[2]) <= centerB && centerB < Number(a[4])) ||
    (Number(b[2]) <= centerA && centerA < Number(b[4]) && Number(a[2]) < Number(b[4]) && Number(b[2]) < Number(a[4]))
}

function nativeChecked(node) {
  if (!node.checkable && !isNativeSwitch(node)) return null
  if (/^(On|Activado|Activada)$/i.test(node.stateDescription)) return true
  if (/^(Off|Desactivado|Desactivada)$/i.test(node.stateDescription)) return false
  if (node.checked === 'true') return true
  if (node.checkable && node.checked === 'false') return false
  return null
}

function permissionControl(screen) {
  const settings = screen.filter(node => node.pkg === settingsPackage)
  if (!settings.some(node => labels(node, /^HomeGym$/i))) return
  const rows = settings.filter(node => node.enabled && labels(node, sourcePermissionLabel) && bounds(node))
  const controls = settings.filter(node => node.enabled && bounds(node) && (isNativeSwitch(node) || node.checkable))
  if (!rows.length) {
    if (!settings.some(node => labels(node, unknownAppsTitle)) || controls.length !== 1 || !isNativeSwitch(controls[0])) return
    return { node: controls[0], checked: nativeChecked(controls[0]) }
  }
  const neighbors = controls.filter(node => rows.some(row => sameRow(node, row)))
  const byClass = neighbors.filter(node => switchClass.test(node.className))
  const byId = neighbors.filter(node => switchId.test(node.id))
  const candidates = byClass.length ? byClass : byId.length ? byId : neighbors
  if (candidates.length > 1) return
  if (candidates.length === 1) return { node: candidates[0], checked: nativeChecked(candidates[0]) }
  // En algunas compilaciones, Ajustes solo publica el texto en un hijo del
  // contenedor táctil. Limitar el fallback al rótulo exacto o a su propio padre.
  const row = rows.find(node => node.clickable) ?? rows[0]
  const parent = screen[row.parent]
  const wrapper = parent?.pkg === settingsPackage && parent.enabled && parent.clickable &&
    sameRow(parent, row) && bounds(parent)
  const node = wrapper ? parent : row
  return { node, checked: nativeChecked(node) }
}

function permissionMode(output) {
  const modes = [...new Set(Array.from(output.matchAll(/\bREQUEST_INSTALL_PACKAGES:\s*(allow|default|deny|ignore|errored)\b/gi),
    match => match[1].toLowerCase()))]
  if (modes.length === 0 && /^No operations\.$/mi.test(output)) return 'default'
  assert.equal(modes.length, 1, 'Android no informó un estado inequívoco para el permiso de HomeGym.')
  return modes[0]
}

function installPermission() {
  return permissionMode(device(['shell', 'cmd', 'appops', 'get', appId, 'REQUEST_INSTALL_PACKAGES']))
}

function permissionControlsSeen(screen) {
  const safe = value => /^[\w.$:/-]{1,120}$/.test(value) ? value : undefined
  return screen.filter(node => node.pkg === settingsPackage &&
    (isNativeSwitch(node) || node.checkable || labels(node, sourcePermissionLabel)))
    .slice(0, 8).map(node => ({
      label: node.labels.find(label => sourcePermissionLabel.test(label)),
      className: safe(node.className),
      id: safe(node.id),
      enabled: node.enabled,
      checkable: node.checkable,
      checked: nativeChecked(node),
      bounds: bounds(node)?.[0],
    }))
}

function tap(node) {
  assert(node.enabled, 'El control está deshabilitado.')
  const match = bounds(node)
  assert(match, 'El control no tiene coordenadas visibles.')
  const [left, top, right, bottom] = match.slice(1).map(Number)
  assert(left < right && top < bottom)
  device(['shell', 'input', 'tap', String(Math.floor((left + right) / 2)), String(Math.floor((top + bottom) / 2))])
}

function legacyPermission() {
  const value = device(['shell', 'settings', 'get', 'global', 'install_non_market_apps'])
  assert.match(value, /^(0|1|null)$/)
  return value === '1'
}

const legacyList = node => node?.pkg === settingsPackage && node.enabled &&
  /^(?:android\.widget\.ListView|android\.support\.v7\.widget\.RecyclerView|androidx\.recyclerview\.widget\.RecyclerView)$/.test(node.className)

function legacyListRow(screen, node) {
  while (node?.pkg === settingsPackage && node.enabled && bounds(node) && !legacyList(node)) {
    const parent = screen[node.parent]
    if (legacyList(parent)) return node
    node = parent
  }
}

function legacyPermissionFocus(screen) {
  const matches = screen.filter(node => node.pkg === settingsPackage && node.enabled && bounds(node) &&
    labels(node, unknownSources))
  assert(matches.length <= 1, 'Hay más de un renglón de orígenes desconocidos.')
  const row = legacyListRow(screen, matches[0])
  const focused = screen.filter(node => node.focused && node.enabled && bounds(node))
  assert(focused.length <= 1 && focused.every(node => node.pkg === settingsPackage), 'Ajustes no tiene un foco inequívoco.')
  const focus = focused[0]
  let current = legacyListRow(screen, focus)
  // ListView puede conservar el foco y marcar solo la fila seleccionada.
  if (legacyList(focus)) {
    const selected = screen.filter(node => node.selected && node.enabled && bounds(node) &&
      node.pkg === settingsPackage && screen[node.parent] === focus)
    assert(selected.length <= 1, 'Ajustes mostró más de una fila seleccionada.')
    current = selected[0]
  }
  return { row, current, list: screen.some(legacyList) }
}

async function activateLegacyPermissionRow(enabled) {
  let state
  await find('foco de la fila de orígenes desconocidos', () => {
    assert.equal(foreground(), settingsPackage)
    assert.notEqual(legacyPermission(), enabled)
    const screen = capture()
    state = legacyPermissionFocus(screen)
    const { row, current, list } = state
    const dialog = legacyWarningState(screen)
    if (!list || dialog.warning || dialog.positive.length || dialog.negative.length) return null
    if (row && row === current && row.clickable) return row
    if (row && current && screen[row.parent] !== screen[current.parent]) return null
    const up = row && current && Number(bounds(row)[4]) <= Number(bounds(current)[2])
    device(['shell', 'input', 'keyevent', up ? 'KEYCODE_DPAD_UP' : 'KEYCODE_DPAD_DOWN'])
    return null
  }, 30).catch(error => {
    throw new Error(error.message + ' Estado del foco: ' + JSON.stringify({
      list: state?.list, row: !!state?.row, focusedRow: !!state?.current, matches: !!state?.row && state.row === state.current,
    }), { cause: error })
  })
  assert.equal(foreground(), settingsPackage)
  assert.notEqual(legacyPermission(), enabled)
  const screen = capture()
  const latest = legacyPermissionFocus(screen)
  const dialog = legacyWarningState(screen)
  assert(!dialog.warning && !dialog.positive.length && !dialog.negative.length, 'Se abrió un diálogo de Ajustes.')
  assert(latest.row && latest.row === latest.current && latest.row.clickable,
    'El foco cambió antes de confirmar la fila de orígenes desconocidos.')
  device(['shell', 'input', 'keyevent', 'KEYCODE_DPAD_CENTER'])
  console.log('Orígenes desconocidos en Ajustes: fila exacta activada con foco comprobado.')
}

function legacyWarningState(screen) {
  const settings = screen.filter(node => node.pkg === settingsPackage)
  const warning = settings.some(node => labels(node, legacyWarning))
  const choices = settings.filter(node => node.enabled && bounds(node) && node.className === 'android.widget.Button')
  const positive = choices.filter(node => node.id === 'android:id/button1' && labels(node, /^(Yes|OK|Sí|Aceptar)$/i))
  const negative = choices.filter(node => node.id === 'android:id/button2' && labels(node, /^(No|Cancel|Cancelar)$/i))
  return { warning, positive, negative, row: settings.some(node => labels(node, unknownSources)) }
}

function legacyPermissionDiagnostics(screen) {
  const title = screen.find(node => node.pkg === settingsPackage && labels(node, unknownSources))
  const row = legacyListRow(screen, title)
  const rowControls = row ? screen.filter(node => legacyListRow(screen, node) === row &&
    (node === row || isNativeSwitch(node) || node.checkable)) : []
  const restrictions = device(['shell', 'dumpsys', 'user'])
  const diagnostic = value => /^[\w.$:/-]{1,120}$/.test(value) ? value : undefined
  return {
    screen: rowControls.slice(0, 6).map(node => ({ className: diagnostic(node.className), id: diagnostic(node.id),
      enabled: node.enabled, focused: node.focused, selected: node.selected, checked: nativeChecked(node),
      clickable: node.clickable, bounds: bounds(node)?.[0] })),
    dialogWindows: screen.filter(node => node.pkg === settingsPackage && /:id\/(?:parentPanel|buttonPanel|alertTitle)$/.test(node.id)).length,
    installRestrictions: ['no_install_unknown_sources', 'no_install_apps']
      .filter(key => new RegExp('(?:^|[\\s{,])' + key + '(?:\\s*[=:]\\s*true|(?=\\s*[,}\\r\\n]|$))', 'm').test(restrictions)),
    policyReported: /(?:Base|Effective|Device policy|Local|Global) restrictions\b/i.test(restrictions),
  }
}

async function setLegacyPermission(enabled) {
  assert.notEqual(legacyPermission(), enabled, 'El ajuste general de instalación ya está en ese estado.')
  device(['shell', 'am', 'start', '-W', '-a', 'android.settings.SECURITY_SETTINGS', '-p', settingsPackage])
  await find('Seguridad de Android en primer plano', () => foreground() === settingsPackage)
  await activateLegacyPermissionRow(enabled)
  if (enabled) {
    let state
    const confirm = await find('confirmación de orígenes desconocidos en Seguridad', () => {
      state = legacyWarningState(capture())
      return state.warning && state.positive.length === 1 && state.negative.length === 1 ? state.positive[0] : null
    }).catch(error => {
      let diagnostic
      try { diagnostic = legacyPermissionDiagnostics(capture()) } catch { diagnostic = { unavailable: true } }
      throw new Error(error.message + ' Estado de Ajustes: ' + JSON.stringify({
        warning: state?.warning, positive: state?.positive.length, negative: state?.negative.length,
        row: state?.row, permission: legacyPermission(), foreground: foreground() === settingsPackage, diagnostic,
      }), { cause: error })
    })
    assert.equal(foreground(), settingsPackage)
    tap(confirm)
  }
  await find('cambio confirmado del ajuste de instalación', () => legacyPermission() === enabled)
  device(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
}

async function finishInstaller() {
  let current = { state: 'unreported' }
  let controls = []
  let stage = 'pantalla-final'
  try {
    const result = await find('cierre o pantalla final del instalador', () => {
      current = foregroundActivity()
      if (!current.package) return null
      if (!installer.test(current.package)) return { current }
      controls = capture(5000).filter(node => node.pkg === current.package &&
        (labels(node, doneAfterInstall) || labels(node, openAfterInstall)))
      const button = controls.find(node => node.enabled && bounds(node) && labels(node, doneAfterInstall)) ??
        controls.find(node => node.enabled && bounds(node) && labels(node, openAfterInstall))
      return button ? { current, button } : null
    }, 8)
    if (result.button) {
      stage = 'cierre-confirmado'
      tap(result.button)
      current = await find('salida del instalador en primer plano', () => {
        const activity = foregroundActivity()
        return activity.package && !installer.test(activity.package) ? activity : null
      }, 12)
    }
    console.log('Primer plano tras la instalación: ' + JSON.stringify(current))
  } catch {
    try { current = foregroundActivity() } catch { current = { state: 'unreported' } }
    console.warn('No se confirmó el cierre del instalador (' + stage + '). Actividad: ' +
      JSON.stringify(current) + '. Controles finales: ' +
      JSON.stringify(controls.slice(0, 4).map(node => ({
        package: node.pkg,
        class: /^[\w.$]+$/.test(node.className) ? node.className : undefined,
        enabled: node.enabled,
        action: labels(node, doneAfterInstall) ? 'done' : 'open',
      }))))
  }
}

const anterior = release(values.anterior)
const actual = release(values.actual)
assert(actual.code > anterior.code)
assert.equal(device(['shell', 'getprop', 'ro.kernel.qemu']), '1')
assert.equal(device(['shell', 'getprop', 'sys.boot_completed']), '1')
const api = Number(device(['shell', 'getprop', 'ro.build.version.sdk']))
assert(api === 24 || api >= 26, 'El ensayo admite Android 7.0 o Android 8 en adelante.')
const legacy = api === 24
if (legacy) {
  assert.equal(device(['shell', 'settings', 'get', 'global', 'airplane_mode_on']), '1')
  assert.match(device(['shell', 'dumpsys', 'connectivity']), /^\s*Active default network: none\s*$/m)
  assert(!legacyPermission(), 'El AVD debe partir con orígenes desconocidos desactivado.')
}
assert.deepEqual(installed(), anterior, 'Debe seguir instalada la versión anterior.')

try {
  await find('confirmación del selector', () => capture().find(appLabel(/^APK verificada\./i)))
  if (legacy) {
    await setLegacyPermission(true)
    await find('vuelta a HomeGym con la verificación vigente', () => foreground() === appId)
  } else {
    tap(await find('botón de instalación habilitado', () => capture().find(install)))
    await find('aviso de permiso requerido', () =>
      capture().find(appLabel(/^Autoriza a HomeGym a instalar aplicaciones desde esta fuente en Ajustes de Android\./i)))
    assert.equal(foreground(), appId, 'HomeGym dejó el primer plano sin que el arnés abriera Ajustes.')
    assert.deepEqual(installed(), anterior, 'Cambió la versión sin permiso.')
    assert(capture().some(install), 'El permiso requerido invalidó la verificación y el ticket.')
    assert.equal(foreground(), appId, 'Se abrió otra pantalla después del aviso de permiso.')

    // Acción del arnés equivalente a navegar a esta pantalla en Ajustes.
    // El permiso cambia únicamente al pulsar el renglón o el interruptor en Ajustes.
    assert.notEqual(installPermission(), 'allow', 'La fuente debía estar desautorizada inicialmente.')
    device(['shell', 'am', 'start', '-W', '-a', 'android.settings.MANAGE_UNKNOWN_APP_SOURCES', '-d', 'package:' + appId])
    let lastSettings
    const toggle = await find('control de permiso para la fuente HomeGym', () => {
      lastSettings = capture()
      return permissionControl(lastSettings)
    }).catch(error => {
      throw new Error(error.message + ' Controles de Ajustes: ' + JSON.stringify(permissionControlsSeen(lastSettings ?? [])))
    })
    assert.equal(foreground(), settingsPackage, 'El permiso debe cambiarse en Ajustes.')
    assert.notEqual(toggle.checked, true, 'El interruptor debía estar apagado inicialmente.')
    tap(toggle.node)
    // AppOps únicamente consulta si el toque real concedió el permiso.
    await find('permiso activado por Ajustes', () => {
      lastSettings = capture()
      const updated = permissionControl(lastSettings)
      return updated && updated.checked !== false && installPermission() === 'allow'
    }).catch(error => {
      throw new Error(error.message + ' Controles de Ajustes tras el toque: ' + JSON.stringify(permissionControlsSeen(lastSettings ?? [])))
    })
    device(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
    await find('vuelta a HomeGym sin reiniciar la app', () => foreground() === appId)
  }
  const retry = legacy ? install : node => node.enabled && node.pkg === appId && node.labels.includes(offlineRetryLabel)
  let lastHomeGym = []
  const retryButton = await find(legacy ? 'instalar con la misma verificación' : 'instalar con la misma verificación tras una consulta sin red',
    () => {
      lastHomeGym = capture()
      return lastHomeGym.find(retry)
    }).catch(error => {
      throw new Error(error.message + ' Estado al volver: ' + JSON.stringify({
        foreground: foreground() === appId,
        ordinaryButton: lastHomeGym.some(install),
        offlineButton: lastHomeGym.some(node => node.pkg === appId && node.labels.includes(offlineRetryLabel)),
        permissionNotice: lastHomeGym.some(appLabel(/^Autoriza a HomeGym a instalar aplicaciones/)),
      }), { cause: error })
    })
  tap(retryButton)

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
  await finishInstaller()
  if (legacy) {
    await setLegacyPermission(false)
    console.log('Instalador Android 7: actualización confirmada a ' + actual.version +
      ' y orígenes desconocidos desactivado de nuevo.')
  } else {
    console.log('Instalador Android: permiso requerido, ajuste explícito, reintento tras fallo de red y actualización a ' + actual.version + '.')
  }
} finally {
  try {
    if (legacy && legacyPermission()) await setLegacyPermission(false)
  } finally {
    try {
      device(['shell', 'rm', '-f', dump])
    } catch {
      console.warn('No se pudo retirar la captura temporal del emulador.')
    }
  }
}
