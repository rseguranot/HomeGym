import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { withFixtureWebView } from './save-cdp.mjs'

export function normalReminder(now) {
  const when = Math.floor(now / 1000) * 1000 + 90_000
  return {
    when,
    notification: {
      id: 41997,
      title: 'Nueva semana disponible',
      body: 'Abre HomeGym para revisar el plan semanal.',
      isExactNotification: false,
      foreground: false,
      schedule: { at: new Date(when).toISOString() },
    },
  }
}

async function scheduleFixture(makePlan) {
  if (document.querySelector('dialog[open]')) throw new Error('Cierra el diálogo del fixture.')
  const { when, notification } = makePlan(Date.now())
  const result = await window.Capacitor.nativePromise('LocalNotifications', 'schedule', { notifications: [notification] })
  if (result.notifications.length !== 1 || result.notifications[0].id !== notification.id) {
    throw new Error('Falta la alarma del fixture.')
  }
  return { when, id: notification.id }
}

async function run(adb, serial) {
  const plan = await withFixtureWebView(adb, serial, async command => {
    const { result, exceptionDetails } = await command('Runtime.evaluate', {
      expression: '(' + scheduleFixture.toString() + ')(' + normalReminder.toString() + ')',
      returnByValue: true, awaitPromise: true,
    })
    assert(!exceptionDetails, 'La WebView no programó la alarma con reloj normal.')
    return result.value
  })
  assert(Number.isSafeInteger(plan?.when) && plan.id === 41997, 'La WebView no confirmó la hora y el ID del ensayo.')
  console.log(JSON.stringify(plan))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await run(...process.argv.slice(2)) } catch (error) {
    console.error(error instanceof assert.AssertionError ? error.message : 'Falló el canal local de la alarma de ensayo.')
    process.exitCode = 1
  }
}
