import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { withFixtureWebView } from './save-cdp.mjs'

export function quietHoursFixture(now) {
  const control = 41998
  const silent = 41999
  const when = new Date(Math.floor(now / 1000) * 1000 + 10 * 60_000)
  const delivery = new Date(when.getTime() + 65 * 60_000)
  const minute = delivery.getHours() * 60 + delivery.getMinutes()
  const notification = {
    title: 'Nueva semana disponible', body: 'Abre HomeGym para revisar el plan semanal.',
    isExactNotification: false, foreground: false, schedule: { at: when.toISOString() },
  }
  return {
    when: when.getTime(), control, silent,
    notifications: [
      { ...notification, id: control },
      { ...notification, id: silent, extra: {
        homegymQuietStart: (minute + 1438) % 1440, homegymQuietEnd: (minute + 5) % 1440,
      } },
    ],
  }
}

async function scheduleFixture(makePlan) {
  if (document.querySelector('dialog[open]')) throw new Error('Cierra el diálogo del fixture.')
  const { when, control, silent, notifications } = makePlan(Date.now())
  const result = await window.Capacitor.nativePromise('LocalNotifications', 'schedule', { notifications })
  const ids = result.notifications.map(item => item.id).sort((a, b) => a - b)
  if (ids.length !== 2 || ids[0] !== control || ids[1] !== silent) throw new Error('Faltan alarmas del fixture.')
  return { when, control, silent }
}

async function run(adb, serial) {
  const plan = await withFixtureWebView(adb, serial, async command => {
    const { result, exceptionDetails } = await command('Runtime.evaluate', {
      expression: '(' + scheduleFixture.toString() + ')(' + quietHoursFixture.toString() + ')',
      returnByValue: true, awaitPromise: true,
    })
    assert(!exceptionDetails, 'La WebView no programó las dos alarmas de silencio.')
    return result.value
  })
  assert(Number.isSafeInteger(plan?.when) && plan.control === 41998 && plan.silent === 41999,
    'La WebView no confirmó la hora y los IDs del ensayo.')
  console.log(JSON.stringify(plan))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await run(...process.argv.slice(2)) } catch (error) {
    console.error(error instanceof assert.AssertionError ? error.message : 'Falló el canal local de alarmas de ensayo.')
    process.exitCode = 1
  }
}
