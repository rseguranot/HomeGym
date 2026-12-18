import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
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

function assertTransferredApk(source) {
  const expected = createHash('sha256').update(readFileSync(source)).digest('hex')
  const temporary = mkdtempSync(join(tmpdir(), 'homegym-selector-'))
  const copy = join(temporary, 'transferida.apk')
  try {
    device(['pull', download, copy], 90000)
    const transferred = createHash('sha256').update(readFileSync(copy)).digest('hex')
    assert.equal(transferred, expected, 'La APK visible en Descargas no coincide con los bytes del host.')
  } finally {
    rmSync(copy, { force: true })
    rmdirSync(temporary)
  }
}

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
  const result = device(['shell', 'uiautomator', 'dump', dump])
  assert.doesNotMatch(result, /(?:^|\n)\s*ERROR:/i, 'UI Automator no produjo una captura nueva.')
  const dom = new JSDOM(device(['exec-out', 'cat', dump]), { contentType: 'text/xml' })
  try {
    const elements = [...dom.window.document.querySelectorAll('node')]
    const indices = new Map(elements.map((node, index) => [node, index]))
    return elements.map(node => ({
      pkg: node.getAttribute('package'),
      labels: ['text', 'content-desc'].map(attr => (node.getAttribute(attr) ?? '').replace(/\s+/g, ' ').trim()),
      className: node.getAttribute('class'),
      resource: node.getAttribute('resource-id') ?? '',
      parent: indices.get(node.parentElement),
      bounds: node.getAttribute('bounds'),
      enabled: node.getAttribute('enabled') === 'true',
      clickable: node.getAttribute('clickable') === 'true',
      focusable: node.getAttribute('focusable') === 'true',
      focused: node.getAttribute('focused') === 'true',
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
const verifiedNotice = appLabel(/^APK verificada\./i)
const rejectedNotice = appLabel(/^No se pudo verificar la APK\b/i)
const cancelledNotice = appLabel(/^Selección cancelada\./i)
const failureLabel = /(?:\b(?:error|failed|denied|couldn.t|cannot|can.t|unable)\b|could not|can not|no (?:se pudo|puedes|se puede)|no responde|keeps stopping|int[eé]ntalo de nuevo)/i
const systemFailure = node => !isApp(node) && labelMatches(node,
  failureLabel)
const diagnosticLabel = /(?:HomeGym|APK|Selección|Instalar|Verificar|Downloads|Descargas|Recientes|Recent|Open from|Abrir desde)/i

function describeScreen(nodes) {
  const packages = Array.from(new Set(nodes.map(node => node.pkg).filter(Boolean))).slice(0, 6)
  const labels = Array.from(new Set(nodes.flatMap(node => node.labels).filter(label =>
    label === filename || diagnosticLabel.test(label) || failureLabel.test(label)))).slice(0, 12)
  return JSON.stringify({
    packages,
    labels: labels.map(label => label.slice(0, 140)),
    verificarHabilitado: nodes.find(verifyButton)?.enabled,
    instalarHabilitado: nodes.find(installButton)?.enabled,
  })
}

function rejectionLog() {
  const pid = device(['shell', 'pidof', '-s', appId])
  assert.match(pid, /^\d+$/, 'No se encontró el proceso de HomeGym para confirmar el rechazo.')
  const log = device(['logcat', '-d', '--pid=' + pid, '-s', 'HomeGymAndroidUpdate:W', '*:S'], 12000)
  const stages = Array.from(log.matchAll(/\brejected stage=([A-Z_]{3,32})\s*$/gm), match => match[1])
  return { pid, stages }
}

function rejectionStage() {
  try {
    const latest = rejectionLog().stages.at(-1)
    return latest ? ' Etapa del verificador: ' + latest + '.' : ''
  } catch {
    return ''
  }
}

function scrollApp(nodes, direction) {
  const surface = nodes.find(node => isApp(node) && node.className === 'android.webkit.WebView')
  const bounds = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(surface?.bounds ?? '')
  if (!bounds) return false
  const [left, top, right, bottom] = bounds.slice(1).map(Number)
  if (right - left < 20 || bottom - top < 80) return false
  const x = Math.floor((left + right) / 2)
  const upper = Math.floor(top + (bottom - top) * 0.43)
  const lower = Math.floor(top + (bottom - top) * 0.68)
  const [from, to] = direction === 'down' ? [lower, upper] : [upper, lower]
  device(['shell', 'input', 'swipe', String(x), String(from), String(x), String(to), '350'])
  return true
}

async function expectSelection(expected) {
  const history = []
  let last = []
  let observedApp = 0
  let scrolled = false
  let captureErrors = 0
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      last = capture()
    } catch {
      captureErrors++
      await wait(350)
      continue
    }
    const summary = describeScreen(last)
    if (history.at(-1) !== summary) {
      history.push(summary)
      if (history.length > 4) history.shift()
    }
    const fail = message => { throw new Error(message + ' Últimas pantallas: ' + history.join(' → ')) }
    if (last.some(cancelledNotice)) fail('Android devolvió la selección como cancelada.')
    if (last.some(systemFailure)) fail('Android mostró un error externo al verificar la selección.')
    const canInstall = last.some(node => node.enabled && installButton(node))
    if (expected === 'rejected' && (last.some(verifiedNotice) || canInstall)) {
      fail('La APK con SHA-256 incorrecto habilitó la instalación.')
    }
    if (last.some(rejectedNotice)) {
      if (expected === 'rejected') return
      fail('HomeGym rechazó la APK después de la selección.' + rejectionStage())
    }
    if (last.some(verifiedNotice) && canInstall) {
      if (scrolled) console.log('El aviso y el botón de instalación se encontraron al desplazar la WebView.')
      return
    }
    if (!last.some(isPicker) && last.some(isApp)) {
      observedApp++
      // El anuncio puede desplazar el aviso hacia abajo o dejarlo arriba si Inicio
      // conserva una posición previa. No hacer gestos dentro de Documentos.
      if (observedApp >= 3) {
        const direction = observedApp <= 5 || observedApp >= 10 ? 'down' : 'up'
        scrolled = scrollApp(last, direction) || scrolled
      }
    }
    await wait(350)
  }
  let outcome = 'No se pudo determinar el estado de la selección.'
  if (last.some(isPicker)) outcome = 'Documentos seguía abierto después de tocar la APK.'
  else if (last.some(verifiedNotice) || last.some(installButton)) {
    outcome = 'HomeGym mostró solo parte de la confirmación; el aviso o el botón puede estar fuera de la vista.'
  } else if (observedApp) {
    outcome = 'HomeGym recuperó el primer plano sin aviso visible de verificación ni rechazo. No se confirmó la respuesta del plugin.'
  }
  throw new Error(outcome + ' Capturas fallidas: ' + captureErrors + '. Últimas pantallas: ' + (history.join(' → ') || '(ninguna)'))
}

async function openSelector() {
  tap(await find('Verificar APK descargada', verifyButton))
  await find('selector del sistema', isPicker)
}

const pickerControls = {
  downloads: /^(Downloads|Descargas)$/i,
  folder: /^Download$/i,
  recent: /^(Recent|Recents|Reciente|Recientes)$/i,
  drawerOpen: /^(Show roots|Open (?:navigation drawer|drawer|from)|Mostrar raíces|Abrir (?:desde|menú de navegación))$/i,
  drawerClose: /^(Hide roots|Close (?:navigation drawer|drawer)|Ocultar raíces|Cerrar (?:menú de navegación|panel de navegación))$/i,
  menu: /^(More options|Más opciones)$/i,
  showStorage: /^(Show internal storage|Mostrar (?:almacenamiento|almac\.) interno)$/i,
  hideStorage: /^(Hide internal storage|Ocultar (?:almacenamiento|almac\.) interno)$/i,
  storage: /^(Internal(?: shared)? storage|Almacenamiento interno(?: compartido)?)$/i,
}
// Opciones de desbordamiento de DocumentsUI en AOSP Nougat. Sirven para
// diagnosticar que hay un menú abierto, nunca como destinos de toque.
const pickerPopupLabels = {
  fileSize: /^(?:(?:Show|Hide) file size|(?:Mostrar|Ocultar) tamaño del archivo)$/i,
  storageSettings: /^(Storage settings|Ajustes de almacenamiento)$/i,
}
const rootsList = node => isPicker(node) && /:id\/roots_list$/.test(node.resource)
const directoryList = node => isPicker(node) && node.resource === node.pkg + ':id/dir_list'
const breadcrumb = node => isPicker(node) && node.resource === node.pkg + ':id/stack'
function visibleBox(node) {
  const match = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(node.bounds ?? '')
  if (!match) return null
  const [left, top, right, bottom] = match.slice(1).map(Number)
  return left < right && top < bottom ? { left, top, right, bottom } : null
}
const validBounds = node => !!visibleBox(node)
const containsBox = (outer, inner) => inner.left >= outer.left && inner.top >= outer.top &&
  inner.right <= outer.right && inner.bottom <= outer.bottom
const visibleRootsList = node => rootsList(node) && validBounds(node)
const visiblePopup = node => isPicker(node) && validBounds(node) && !rootsList(node) && (
  /(?:PopupDecorView|ListMenuItemView|DropDownListView|\.ListView)$/.test(node.className ?? '') ||
  /:id\/menu_(?:advanced|file_size|settings)$/.test(node.resource) ||
  labelMatches(node, pickerControls.showStorage) || labelMatches(node, pickerControls.hideStorage) ||
  Object.values(pickerPopupLabels).some(pattern => labelMatches(node, pattern)))
const filenameStem = filename.slice(0, -4)
const fileType = /^(?:\.?APK(?: file)?|Archivo APK|application\/vnd\.android\.package-archive)$/i

function pickerTarget(node, nodes) {
  if (!node.enabled || !node.bounds) return null
  const parent = nodes[node.parent]
  return !node.clickable && isPicker(parent ?? {}) && parent.enabled && parent.clickable && parent.bounds
    ? parent : node
}

function hasFixtureName(node, nodes) {
  if (node.labels.includes(filename)) return true
  const row = nodes[node.parent]
  return node.labels.includes(filenameStem) && (node.labels.some(label => fileType.test(label)) ||
    (row?.clickable && isPicker(row) && nodes.some(neighbor => neighbor.parent === node.parent &&
      isPicker(neighbor) && neighbor.labels.some(label => fileType.test(label)))))
}

function fixtureDocument(nodes, eligible = () => true) {
  const matches = new Map()
  for (const node of nodes) {
    if (!isPicker(node) || !node.enabled || !eligible(node) || !hasFixtureName(node, nodes)) continue
    const target = pickerTarget(node, nodes)
    if (target) matches.set(target.bounds, target)
  }
  if (matches.size > 1) return { ambiguous: true }
  return matches.values().next().value
}

function pickerButtons(nodes, pattern) {
  const buttons = new Map()
  for (const node of nodes) {
    if (!pickerLabel(pattern)(node)) continue
    const target = pickerTarget(node, nodes)
    if (target?.clickable && validBounds(target)) buttons.set(target.pkg + ' ' + target.bounds, target)
  }
  return [...buttons.values()]
}

function pickerControl(nodes, control) {
  if (control === 'menu' || control === 'drawerClose') {
    return pickerButtons(nodes, pickerControls[control])[0] ?? null
  }
  const candidates = nodes.filter(node => node.enabled && pickerLabel(pickerControls[control])(node))
  if (control === 'drawerOpen') {
    // «Open from» también puede ser el título del cajón, separado del botón real.
    const button = candidates.find(node => node.clickable || /(?:Image)?Button$/.test(node.className ?? ''))
    return button ? pickerTarget(button, nodes) : null
  }
  if (control === 'downloads') {
    const row = candidates.find(node => node.clickable || nodes[node.parent]?.clickable)
    if (row) return pickerTarget(row, nodes)
  }
  return candidates.length ? pickerTarget(candidates[0], nodes) : null
}

function storageMenuOption(nodes) {
  const show = pickerControl(nodes, 'showStorage')
  if (show && validBounds(show)) return { show }
  const hide = pickerControl(nodes, 'hideStorage')
  return hide && validBounds(hide) ? { alreadyShown: true } : null
}

const storageLabel = (node, storageNames) => isPicker(node) &&
  node.labels.some(label => pickerControls.storage.test(label) || storageNames.has(label))

function pickerListItem(node, nodes, isList) {
  const title = visibleBox(node)
  if (!node.enabled || !title) return null
  let row = node
  for (let parent = nodes[row.parent]; parent; parent = nodes[row.parent]) {
    if (parent.pkg !== node.pkg || !parent.enabled) return null
    if (!isList(parent)) {
      row = parent
      continue
    }
    // DocumentsUI anida el título en la fila y puede omitir clickable en el XML.
    const list = visibleBox(parent)
    const item = visibleBox(row)
    if (!list || !item || row.bounds === parent.bounds ||
        (node !== row && !row.clickable && node.resource !== 'android:id/title')) return null
    if (!containsBox(item, title) || !containsBox(list, item)) return null
    return row
  }
  return null
}

const storageRow = (node, nodes) => pickerListItem(node, nodes, rootsList)

function downloadTitle(node, nodes) {
  return pickerLabel(pickerControls.folder)(node) && node.resource === 'android:id/title'
    ? pickerListItem(node, nodes, directoryList) : null
}

function downloadFolder(nodes) {
  if (nodes.some(visibleRootsList) || nodes.some(visiblePopup)) return null
  const candidates = new Set()
  for (const node of nodes) {
    const row = downloadTitle(node, nodes)
    if (!row) continue
    candidates.add(row)
  }
  if (candidates.size > 1) throw new Error('Documentos mostró varios títulos visibles de la carpeta Download.')
  return candidates.values().next().value
}

const pickerSelectionMode = nodes => nodes.some(node => isPicker(node) && validBounds(node) && (
  /:id\/action_mode_(?:bar|close_button)$/.test(node.resource) ||
  labelMatches(node, /^\d+\s+(?:selected|seleccionad[oa]s?)$/i)))

function legacyRowFocus(nodes, row, label) {
  if (pickerSelectionMode(nodes)) throw new Error('Documentos está en modo selección. No se activó ' + label + '.')
  const focused = nodes.filter(node => node.enabled && node.focusable && node.focused && validBounds(node))
  if (focused.some(node => node.pkg !== row.pkg)) throw new Error('El foco salió de Documentos. No se activó ' + label + '.')
  if (focused.length > 1) throw new Error('Documentos mostró más de un control con foco. No se activó ' + label + '.')
  const focus = focused[0]
  return { row, focus, focusRow: focus ? pickerListItem(focus, nodes, directoryList) : null }
}

function legacyFolderFocus(nodes) {
  const row = downloadFolder(nodes)
  if (!row) return null
  return {
    ...legacyRowFocus(nodes, row, 'Download'),
    list: nodes[row.parent],
    fixtureWasVisible: !!fixtureDocument(nodes),
  }
}

function legacyRowNavigationKey({ row, focusRow }) {
  if (!focusRow) return 'KEYCODE_DPAD_DOWN'
  const from = visibleBox(focusRow)
  const target = visibleBox(row)
  if (from.bottom <= target.top) return 'KEYCODE_DPAD_DOWN'
  if (from.top >= target.bottom) return 'KEYCODE_DPAD_UP'
  if (from.right <= target.left) return 'KEYCODE_DPAD_RIGHT'
  if (from.left >= target.right) return 'KEYCODE_DPAD_LEFT'
  throw new Error('El foco no identifica la fila esperada ni una dirección segura dentro del listado.')
}

async function activateLegacyRow(read, label, resolve) {
  for (let step = 0; step <= 14; step++) {
    const state = await read('la fila de ' + label + ' y su estado de foco', resolve)
    if (state.focus && state.focus === state.row) {
      device(['shell', 'input', 'keyevent', 'KEYCODE_ENTER'])
      return state
    }
    if (step === 14) break
    device(['shell', 'input', 'keyevent', legacyRowNavigationKey(state)])
    await wait(350)
  }
  throw new Error(label + ' no obtuvo foco mediante DPAD. No se envió Enter.')
}

const openLegacyDownload = read => activateLegacyRow(read, 'Download', legacyFolderFocus)

function downloadBreadcrumb(node, nodes) {
  if (!pickerLabel(pickerControls.folder)(node) || !node.enabled) return false
  const title = visibleBox(node)
  if (!title) return false
  for (let ancestor = node; ancestor?.pkg === node.pkg && ancestor.enabled; ancestor = nodes[ancestor.parent]) {
    if (breadcrumb(ancestor)) {
      const bounds = visibleBox(ancestor)
      return !!bounds && containsBox(bounds, title)
    }
  }
  return false
}

const downloadIsOpen = nodes => !nodes.some(visibleRootsList) && !nodes.some(visiblePopup) &&
  nodes.some(node => downloadBreadcrumb(node, nodes))

function legacyApkLocation(nodes, beforeEnter) {
  if (nodes.some(visibleRootsList) || nodes.some(visiblePopup)) return null
  if (pickerSelectionMode(nodes)) throw new Error('Documentos está en modo selección. No se activó la APK.')
  const lists = nodes.filter(node => directoryList(node) && node.enabled && validBounds(node))
  if (lists.length !== 1) return null
  const list = lists[0]
  const knownFolder = downloadIsOpen(nodes)
  // Sin breadcrumb, la APK debe ser nueva respecto al estado anterior a Enter.
  // Exigir el mismo rectángulo del listado y que no quede una fila Download.
  if (!knownFolder && (!beforeEnter || beforeEnter.fixtureWasVisible || list.pkg !== beforeEnter.list.pkg ||
      list.bounds !== beforeEnter.list.bounds || nodes.some(node => breadcrumb(node) && validBounds(node)) ||
      nodes.some(node => isPicker(node) && node.resource === 'android:id/title' && labelMatches(node, pickerControls.folder)))) return null
  const rows = new Set()
  for (const node of nodes) {
    if (node.pkg !== list.pkg || !(knownFolder ? hasFixtureName(node, nodes) : node.labels.includes(filename))) continue
    const row = pickerListItem(node, nodes, directoryList)
    if (row && nodes[row.parent] === list) rows.add(row)
  }
  if (rows.size > 1) return { ambiguous: true }
  const row = rows.values().next().value
  return row ? { row, list, knownFolder } : null
}

function legacyDownloadProbe(beforeEnter) {
  let previous = ''
  return nodes => {
    const apk = legacyApkLocation(nodes, beforeEnter)
    if (!apk) { previous = ''; return null }
    if (apk.ambiguous || apk.knownFolder) return apk
    const position = apk.row.pkg + ' ' + apk.row.bounds
    if (position === previous) return apk
    previous = position
    return null
  }
}

async function activateLegacyApk(read, confirmed, beforeEnter) {
  await activateLegacyRow(read, 'la APK exacta en Download', nodes => {
    const current = legacyApkLocation(nodes, beforeEnter)
    if (current?.ambiguous) return current
    if (!current || current.knownFolder !== confirmed.knownFolder || current.list.pkg !== confirmed.list.pkg ||
        current.list.bounds !== confirmed.list.bounds) {
      throw new Error('Cambió la ruta o desapareció la APK exacta de Download. No se envió Enter.')
    }
    return legacyRowFocus(nodes, current.row, 'la APK')
  })
}

function legacyStorageRoot(nodes, storageNames) {
  const matches = nodes.filter(node => storageLabel(node, storageNames))
    .map(node => storageRow(node, nodes)).filter(Boolean)
  const rows = new Map(matches.map(row => [row.pkg + ' ' + row.bounds, row]))
  if (rows.size > 1) throw new Error('Documentos mostró varias filas visibles con el nombre exacto del almacenamiento interno.')
  return rows.values().next().value
}

function legacyStorageMenuProbe(before, menu) {
  const hadRoots = before.some(visibleRootsList)
  let confirmedClosed = false
  return nodes => {
    const option = storageMenuOption(nodes)
    if (option) return option
    const menus = pickerButtons(nodes, pickerControls.menu)
    const currentMenu = menus.length === 1 ? menus[0] : null
    const drawer = pickerControl(nodes, 'drawerOpen')
    // El primer toque puede haber cerrado el cajón al caer sobre su fondo.
    // Exigir dos capturas con el cajón fuera, la misma barra y ningún popup.
    const closed = hadRoots && nodes.some(node => node.parent === undefined && node.pkg === menu.pkg) &&
      !nodes.some(rootsList) && !nodes.some(visiblePopup) &&
      !nodes.some(node => isPicker(node) && labelMatches(node, pickerControls.drawerClose)) &&
      drawer && validBounds(drawer) && drawer.pkg === menu.pkg &&
      currentMenu?.pkg === menu.pkg && currentMenu.bounds === menu.bounds
    if (closed && confirmedClosed) return { retry: currentMenu }
    confirmedClosed = !!closed
    return null
  }
}

function describePicker(nodes, storageNames) {
  const picker = nodes.filter(isPicker)
  const controls = Object.entries(pickerControls).filter(([, pattern]) =>
    picker.some(node => labelMatches(node, pattern))).map(([name]) => name)
  const storage = picker.filter(node => storageLabel(node, storageNames))
  if (storage.length) controls.push('deviceStorage')
  if (picker.some(rootsList)) controls.push('rootsList')
  if (picker.some(visiblePopup)) controls.push('overflowPopup')
  if (pickerSelectionMode(nodes)) controls.push('selectionMode')
  const labels = { drawerOpen: pickerControls.drawerOpen, drawerClose: pickerControls.drawerClose,
    menu: pickerControls.menu, showStorage: pickerControls.showStorage, hideStorage: pickerControls.hideStorage,
    ...pickerPopupLabels }
  const names = picker.filter(node => node.labels.includes(filename) || node.labels.includes(filenameStem))
  return {
    packages: [...new Set(nodes.map(node => node.pkg).filter(pkg => /^[a-zA-Z0-9_.]+$/.test(pkg ?? '')))].slice(0, 4),
    controls,
    directory: picker.some(node => directoryList(node) && validBounds(node)),
    breadcrumb: downloadIsOpen(nodes) ? 'download' : picker.some(node => breadcrumb(node) && validBounds(node)) ? 'other' : 'none',
    candidates: [
      ...storage.slice(0, 4).map(node => {
        const row = storageRow(node, nodes)
        return { label: 'deviceStorage', enabled: node.enabled, visible: validBounds(node),
          rowVisible: !!row, rowClickable: row?.clickable === true }
      }),
      ...picker.filter(node => labelMatches(node, pickerControls.folder)).slice(0, 4).map(node => {
        const row = downloadTitle(node, nodes)
        return { label: 'folder', enabled: node.enabled, visible: validBounds(node),
          directoryTitle: !!row, rowFocusable: row?.focusable === true, rowFocused: row?.focused === true,
          breadcrumb: downloadBreadcrumb(node, nodes) }
      }),
      ...Object.entries(labels).flatMap(([label, pattern]) => picker.filter(node => labelMatches(node, pattern))
        .map(node => {
          const target = pickerTarget(node, nodes)
          return { label, enabled: node.enabled, clickable: target?.clickable === true, visible: !!target && validBounds(target) }
        })),
    ].slice(0, 12),
    fixture: names.slice(0, 4).map(node => ({
      name: node.labels.includes(filename) ? 'complete' : 'stem',
      enabled: node.enabled,
      clickable: node.clickable,
      apkType: node.labels.some(label => fileType.test(label)) || Boolean(nodes[node.parent]?.clickable &&
        picker.some(neighbor => neighbor.parent === node.parent && neighbor.labels.some(label => fileType.test(label)))),
    })),
  }
}

async function selectFixtureDocument(legacy) {
  const storageNames = new Set()
  if (legacy) {
    for (const args of [['settings', 'get', 'global', 'device_name'], ['getprop', 'ro.product.model']]) {
      try {
        const name = device(['shell', ...args], 4000).replace(/\s+/g, ' ').trim()
        if (name && name !== 'null') storageNames.add(name)
      } catch {}
    }
  }
  const history = []
  async function read(stage, choose) {
    for (let attempt = 0; attempt < 7; attempt++) {
      let nodes
      try { nodes = capture() } catch { await wait(350); continue }
      const summary = JSON.stringify(describePicker(nodes, storageNames))
      if (history.at(-1) !== summary) {
        history.push(summary)
        if (history.length > 4) history.shift()
      }
      const result = choose(nodes)
      if (result?.ambiguous) throw new Error('Documentos mostró varias filas para el nombre del fixture.')
      if (result) return result
      await wait(350)
    }
    throw new Error('Android no mostró ' + stage + '.')
  }

  const root = nodes => legacyStorageRoot(nodes, storageNames)
  const control = (nodes, key) => pickerControl(nodes, key)
  try {
    if (legacy) {
      const initial = await read('el archivo o la navegación de Documentos', nodes => {
        const file = legacyApkLocation(nodes)
        if (file) return file.ambiguous ? file : { file }
        const navigation = root(nodes) || control(nodes, 'drawerOpen') || control(nodes, 'drawerClose') || control(nodes, 'menu')
        return navigation ? { nodes } : null
      })
      if (initial.file) { await activateLegacyApk(read, initial.file); return }
      let nodes = initial.nodes
      if (!root(nodes) && !nodes.some(visibleRootsList) && !control(nodes, 'drawerClose') &&
          !control(nodes, 'menu') && control(nodes, 'drawerOpen')) {
        tap(control(nodes, 'drawerOpen'))
        nodes = await read('las raíces de Documentos', nodes =>
          root(nodes) || control(nodes, 'drawerClose') ? nodes : null)
      }
      if (!root(nodes)) {
        const close = control(nodes, 'drawerClose')
        // Nougat incluye roots_list en algunas capturas con el cajón cerrado.
        // Solo accionar el cierre si Android expone su botón pulsable.
        if (close) tap(close)
        const firstMenu = close ? null : control(nodes, 'menu')
        const menuState = firstMenu ? { nodes, menu: firstMenu } : await read('Más opciones de Documentos', nodes => {
          const menu = control(nodes, 'menu')
          return menu ? { nodes, menu } : null
        })
        tap(menuState.menu)
        let storageOption = await read('la opción de almacenamiento interno',
          legacyStorageMenuProbe(menuState.nodes, menuState.menu))
        if (storageOption.retry) {
          tap(storageOption.retry)
          storageOption = await read('la opción de almacenamiento interno tras reabrir el menú', storageMenuOption)
        }
        if (storageOption.show) tap(storageOption.show)
        else device(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
        // Según la imagen, habilitar el almacenamiento deja el cajón abierto o
        // vuelve al contenido. Identificar de nuevo el control antes de tocarlo.
        const location = await read('el almacenamiento interno o el botón de raíces', nodes => {
          const storage = root(nodes)
          const drawer = nodes.some(visibleRootsList) ? null : control(nodes, 'drawerOpen')
          return storage ? { storage } : drawer ? { drawer } : null
        })
        if (location.drawer) tap(location.drawer)
        tap(location.storage ?? await read('la raíz de almacenamiento interno', root))
      } else {
        tap(root(nodes))
      }
      const beforeEnter = await openLegacyDownload(read)
      const confirmed = await read('la APK exacta en la carpeta Download confirmada', legacyDownloadProbe(beforeEnter))
      await activateLegacyApk(read, confirmed, beforeEnter)
      return
    } else {
      const initial = await read('el archivo o la navegación del selector', nodes => {
        const file = fixtureDocument(nodes)
        if (file) return file.ambiguous ? file : { file }
        const drawer = control(nodes, 'drawerOpen')
        const downloads = control(nodes, 'downloads')
        return drawer ? { drawer } : downloads ? { downloads } : null
      })
      if (initial.file) { tap(initial.file); return }
      if (initial.drawer) tap(initial.drawer)
      tap(initial.downloads ?? await read('la raíz Descargas', nodes => control(nodes, 'downloads')))
    }
    tap(await read('la APK exacta en Descargas', fixtureDocument))
  } catch (error) {
    throw new Error(error.message + ' Últimas pantallas de Documentos: ' + (history.join(' → ') || '(ninguna)'))
  }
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

  const sdkVersion = Number(device(['shell', 'getprop', 'ro.build.version.sdk']))
  staged = true
  if (sdkVersion === 36) {
    // El anuncio conserva el hash de la APK actual. El selector recibe primero
    // una APK firmada diferente, con el mismo nombre visible de la prueba.
    device(['push', apkAnterior, download], 90000)
    assertTransferredApk(apkAnterior)
    const before = rejectionLog()
    await openSelector()
    await selectFixtureDocument(false)
    await expectSelection('rejected')
    const after = rejectionLog()
    assert.equal(after.pid, before.pid, 'El proceso cambió al rechazar la APK.')
    assert.deepEqual(after.stages, [...before.stages, 'DIGEST'], 'El plugin debe rechazar por SHA-256.')
    assert.equal(installedCode(), anterior.code, 'El rechazo cambió la versión instalada.')
    console.log('Selector real: el SHA-256 incorrecto se rechazó antes de habilitar la instalación.')
  }

  device(['push', apkActual, download], 90000)
  assertTransferredApk(apkActual)
  await openSelector()
  await selectFixtureDocument(sdkVersion === 24)
  await expectSelection('verified')
  assert.equal(installedCode(), anterior.code, 'La verificación cambió la versión instalada.')
  console.log('Selector real: cancelación y validación de ' + actual.version + ' correctas. Sigue instalada ' + anterior.version + '.')
} finally {
  try {
    device(['shell', 'rm', '-f', dump, ...(staged ? [download] : [])])
  } catch {
    console.warn('No se pudieron retirar los archivos temporales del emulador.')
  }
}
