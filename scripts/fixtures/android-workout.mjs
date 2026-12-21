import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { withFixtureWebView } from './android-reminders/save-cdp.mjs'

const appId = 'com.rseguranot.homegym'

export async function backgroundWorkout(device, wait = sleep) {
  const pid = device(['shell', 'pidof', '-s', appId])
  assert(/^\d{1,10}$/.test(pid), 'No se pudo identificar el proceso del entrenamiento.')
  const home = device(['shell', 'cmd', 'package', 'resolve-activity', '--brief',
    '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.HOME'])
    .split(/\r?\n/).at(-1)?.split('/')[0]
  assert(/^[\w.]+$/.test(home ?? '') && home !== appId && home !== 'android', 'El AVD no tiene un lanzador definido.')
  const foreground = () => {
    const activities = device(['shell', 'dumpsys', 'activity', 'activities'])
    return (/^\s*topResumedActivity\s*[:=][^\r\n]*\bu0\s+([\w.]+)\//m.exec(activities) ??
      /^\s*mResumedActivity\s*[:=][^\r\n]*\bu0\s+([\w.]+)\//m.exec(activities))?.[1]
  }
  async function expectForeground(expected, message) {
    for (let attempt = 0; attempt < 12; attempt++) {
      if (foreground() === expected) return
      await wait(200)
    }
    assert.fail(message)
  }
  assert.equal(foreground(), appId, 'HomeGym debe estar en primer plano al empezar la prueba.')
  device(['shell', 'input', 'keyevent', 'KEYCODE_HOME'])
  await expectForeground(home, 'Android no volvió al lanzador con la sesión en marcha.')
  await wait(6000)
  assert.equal(foreground(), home, 'HomeGym volvió al primer plano sin intervención del ensayo.')
  device(['shell', 'am', 'start', '-W', '-n', appId + '/.MainActivity'], 20_000)
  await expectForeground(appId, 'Android no devolvió HomeGym al primer plano.')
  assert.equal(device(['shell', 'pidof', '-s', appId]), pid, 'Android reinició el proceso durante la pausa de fondo.')
}

// La sonda de ensayo interactúa con la interfaz y solo devuelve estados y coordenadas.
export function workoutProbe(action, selector, label) {
  const player = document.querySelector('dialog[open][aria-label="Entrenamiento guiado"]')
  const normalize = value => (value || '').replace(/\s+/g, ' ').trim()
  const text = node => normalize(node.getAttribute('aria-label') || node.textContent)
  const mondayWorkouts = () => [...document.querySelectorAll('.calendar > .week button.has[aria-pressed]')]
    .filter(node => /^lunes\b/i.test(text(node)))
  const count = player?.querySelector('[role="progressbar"][aria-label="Repeticiones guiadas"]')
  const correction = player?.querySelector('#session-reps')
  if (action === 'state') {
    return {
      reps: count ? Number(count.getAttribute('aria-valuenow')) : null,
      correction: !!correction && correction.value === '10',
      corrected: [...(player?.querySelectorAll('[role="status"]') ?? [])].some(node => text(node).includes('Registradas 8')),
      second: /^Serie 2 de \d+$/.test(normalize(player?.querySelector('.session-phase')?.textContent)),
      monday: mondayWorkouts().some(node => node.getAttribute('aria-pressed') === 'true'),
      training: !!document.querySelector('nav button[aria-label="Entrenamiento"][aria-current="page"]'),
      timeOrigin: performance.timeOrigin,
    }
  }
  const root = action === 'player' ? player : document
  const candidates = label === 'lunes'
    ? mondayWorkouts()
    : [...(root?.querySelectorAll(selector) ?? [])].filter(node => text(node) === label)
  const matches = candidates.filter(node => node.getClientRects().length && !node.matches(':disabled,[aria-disabled="true"]'))
  if (matches.length !== 1) return null
  const element = matches[0]
  element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  const box = element.getBoundingClientRect()
  const x = Math.round((Math.max(0, box.left) + Math.min(innerWidth, box.right)) / 2)
  const y = Math.round((Math.max(0, box.top) + Math.min(innerHeight, box.bottom)) / 2)
  return element.contains(document.elementFromPoint(x, y)) ? { x, y } : null
}

async function workoutRecoveryProbe() {
  const controls = [...document.querySelectorAll('button')].filter(node => node.getClientRects().length)
  const labels = ['Abrir sesión', 'Empezar entrenamiento', 'Ver resultado']
  const buttons = labels.map(label => ({ label,
    visible: controls.filter(node => node.textContent.trim() === label).length,
    enabled: controls.filter(node => node.textContent.trim() === label && !node.disabled).length,
  }))
  const calendar = [...document.querySelectorAll('.calendar button[aria-pressed="true"]')].map(node => ({
    monday: /^lunes\b/i.test(node.getAttribute('aria-label') || ''), workout: node.classList.contains('has'),
  }))
  const navigation = ['Inicio', 'Entrenamiento', 'Alimentación', 'Progreso', 'Familia']
  const active = document.querySelector('nav button[aria-current="page"]')?.getAttribute('aria-label')
  const storage = await new Promise(resolve => {
    const request = indexedDB.open('homegym-training')
    request.onupgradeneeded = () => request.transaction.abort()
    request.onerror = () => resolve({ readable: false })
    request.onsuccess = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('sessions')) {
        db.close()
        resolve({ readable: false })
        return
      }
      const rows = db.transaction('sessions', 'readonly').objectStore('sessions').getAll(undefined, 8)
      rows.onerror = () => { db.close(); resolve({ readable: false }) }
      rows.onsuccess = () => {
        db.close()
        const sessions = rows.result.map(row => row.session)
        resolve({ readable: true, rows: sessions.length,
          pausedAtThree: sessions.filter(session => session?.mode?.type === 'paused' && session.sets?.[1]?.coached === 3).length })
      }
    }
  })
  return { tab: navigation.includes(active) ? active : null, calendar, buttons, storage }
}

export async function runWorkoutFixture(command, phase, background) {
  const inspect = async (...args) => {
    const { result, exceptionDetails } = await command('Runtime.evaluate', {
      expression: '(' + workoutProbe.toString() + ')(...' + JSON.stringify(args) + ')', returnByValue: true,
    })
    assert(!exceptionDetails, 'No se pudo leer la interfaz del entrenamiento.')
    return result.value
  }
  async function waitFor(read, failure, ms = 10_000) {
    const end = performance.now() + ms
    do {
      const result = await read()
      if (result) return result
      await sleep(120)
    } while (performance.now() < end)
    throw new assert.AssertionError({ message: failure })
  }
  const state = () => inspect('state')
  const control = (label, scope = 'page', selector = 'button') =>
    waitFor(() => inspect(scope, selector, label), 'No se encontró el control «' + label + '».')
  async function tap(label, scope, selector) {
    const { x, y } = await control(label, scope, selector)
    await command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await command('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const secondAt = count => state().then(s => s.second && s.reps === count)
  async function reportRecovery() {
    const { result, exceptionDetails } = await command('Runtime.evaluate', {
      expression: '(' + workoutRecoveryProbe.toString() + ')()', awaitPromise: true, returnByValue: true,
    })
    console.log('Sonda de sesión Android: ' + JSON.stringify(exceptionDetails ? { unavailable: true } : result.value))
  }

  try {
    if (!(await state()).training) {
      await tap('Entrenamiento', 'page', 'nav button')
      try {
        await waitFor(async () => (await state()).training, 'La pestaña Entrenamiento no se activó.', 2500)
      } catch (error) {
        // Repetir únicamente cuando la primera pulsación no activó la pestaña.
        if (!(error instanceof assert.AssertionError)) throw error
        if (!(await state()).training) await tap('Entrenamiento', 'page', 'nav button')
        await waitFor(async () => (await state()).training, 'La pestaña Entrenamiento no se activó tras volver a pulsarla.')
      }
    }
    if (!(await state()).monday) await tap('lunes')
    await waitFor(async () => (await state()).monday, 'El lunes no quedó seleccionado en el calendario de Entrenamiento.')
    assert((await state()).training, 'La app salió de Entrenamiento al seleccionar el lunes.')
  } catch (error) {
    await reportRecovery()
    throw error
  }
  if (phase === 'guardar') {
    await tap('Ajustar solo esta sesión', 'page', 'summary')
    await tap('Piernas')
    await tap('Empezar entrenamiento')
    await waitFor(async () => (await state()).correction, 'No terminó la primera serie de diez repeticiones.', 75_000)
    // El valor previo ocupa el campo numérico. CDP ingresa la corrección mediante el teclado.
    await command('Runtime.evaluate', { expression: `(() => {
      const reps = document.querySelector('#session-reps')
      reps?.focus()
      reps?.select()
    })()` })
    await command('Input.insertText', { text: '8' })
    await tap('Corregir', 'player')
    await waitFor(async () => (await state()).corrected, 'El descanso no mostró la corrección a ocho repeticiones.')
    await waitFor(() => secondAt(3), 'No se alcanzó la tercera repetición de la segunda serie.', 45_000)
    await tap('Pausar', 'player')
    await control('Reanudar', 'player')
    assert(await secondAt(3), 'La segunda serie no quedó en tres repeticiones al pausar.')
    await tap('Guardar y salir', 'player')
    await control('Abrir sesión')
    await reportRecovery()
    console.log('Android sin red: segunda serie pausada en tres repeticiones y guardada.')
    return
  }
  try {
    await tap('Abrir sesión')
  } catch (error) {
    await reportRecovery()
    throw error
  }
  await control('Reanudar', 'player')
  await control('Reiniciar serie', 'player')
  assert(await secondAt(3), 'Android no recuperó la tercera repetición de la segunda serie.')
  await tap('Terminar entrenamiento', 'player')
  await tap('Cancelar')
  await control('Reanudar', 'player')
  assert(await secondAt(3), 'Cancelar el cierre cambió la serie en pausa.')
  await tap('Reanudar', 'player')
  await waitFor(() => secondAt(4), 'La sesión recuperada no reanudó el conteo.', 7000)
  const beforeBackground = await state()
  await background()
  await control('Reanudar', 'player')
  const paused = await state()
  assert.equal(paused.timeOrigin, beforeBackground.timeOrigin, 'Android recreó la página del entrenamiento.')
  assert(paused.second && paused.reps >= 4 && paused.reps <= 5, 'La serie avanzó mientras HomeGym estaba en segundo plano.')
  await sleep(4500)
  await control('Reanudar', 'player')
  assert(await secondAt(paused.reps), 'La serie continuó sola al volver desde el lanzador.')
  console.log('Android sin red: Inicio del sistema pausó la serie y el mismo reproductor conservó su conteo.')
  await tap('Reiniciar serie', 'player')
  await waitFor(() => secondAt(0), 'La segunda serie no se reinició desde cero.', 2500)
  await waitFor(() => secondAt(1), 'La segunda serie reiniciada no contó la primera repetición.', 6000)
  await tap('Pausar', 'player')
  await tap('Terminar entrenamiento', 'player')
  await tap('Confirmar')
  const rows = await waitFor(async () => {
    const { result } = await command('Runtime.evaluate', {
      expression: `Array.from(document.querySelectorAll('.session-results .row'), row => [
        row.firstChild?.textContent?.trim(), row.querySelector('b')?.textContent?.trim()
      ]).filter(([label]) => ['Repeticiones guiadas', 'Repeticiones registradas'].includes(label))`, returnByValue: true,
    })
    return result.value?.length === 2 && result.value
  }, 'No apareció el resumen después de confirmar el cierre.')
  assert.deepEqual(rows, [['Repeticiones guiadas', '11'], ['Repeticiones registradas', '9']],
    'El cierre no conservó la corrección de la primera serie.')
  console.log('Android sin red: reanudación, reinicio de la segunda serie y total corregido verificados.')
}

async function main() {
  const [adb, serial, phase] = process.argv.slice(2)
  assert(adb && /^emulator-\d+$/.test(serial ?? '') && ['guardar', 'reabrir'].includes(phase),
    'Selecciona el emulador y una fase de entrenamiento de ensayo.')
  const device = (args, timeout = 7000) => execFileSync(adb, ['-s', serial, ...args], {
    encoding: 'utf8', timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
  const network = device(['shell', 'dumpsys', 'connectivity'])
  assert(/^[ \t]*Active default network: none\r?$/m.test(network), 'El emulador debe tener la red predeterminada apagada.')
  await withFixtureWebView(adb, serial, command => runWorkoutFixture(command, phase, () => backgroundWorkout(device)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main()
  } catch (error) {
    console.error(error instanceof assert.AssertionError ? error.message : 'Falló el acceso de ensayo a la WebView local.')
    process.exitCode = 1
  }
}
