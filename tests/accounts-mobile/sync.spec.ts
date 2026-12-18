import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
declare const labSync: typeof import('../integration/sync-lab')
test('recupera la respuesta perdida y conserva un cierre rechazado al recargar', async ({
  browser,
  page,
  context,
  browserName,
}) => {
  const origin = 'http://127.0.0.1:' + (browserName === 'webkit' ? 4194 : 4193)
  const script = await build({
    entryPoints: ['tests/integration/sync-lab.ts'],
    bundle: true,
    format: 'iife',
    globalName: 'labSync',
    write: false,
    define: { 'import.meta.env': JSON.stringify({ MODE: 'lab' }) },
  })
  const content = script.outputFiles[0].text
  // El laboratorio de sincronización nunca activa audio ni captura voz.
  await page.addInitScript(() => {
    for (const name of [
      'AudioContext',
      'webkitAudioContext',
      'speechSynthesis',
      'SpeechRecognition',
      'webkitSpeechRecognition',
    ])
      Object.defineProperty(window, name, { value: undefined, configurable: true })
  })
  await page.goto(origin)
  await page.getByText('Entrar al laboratorio').waitFor()
  await page.addScriptTag({ content })
  const workout = await page.evaluate(() => labSync.setup())
  expect(await page.evaluate((id) => labSync.flush(id), workout.profile)).toEqual({
    sent: 0,
    failed: 0,
  })
  await context.setOffline(true)
  await page.evaluate((w) => labSync.finish(w), workout)
  expect(await page.evaluate((id) => labSync.flush(id), workout.profile)).toEqual({
    sent: 0,
    failed: 1,
  })
  await context.setOffline(false)
  const keys: string[] = []
  await page.route('**/account', async (route) => {
    const cmd = route.request().postDataJSON()
    if (cmd.type === 'recordWorkout') {
      keys.push(cmd.idempotencyKey)
      if (keys.length === 1) {
        const response = await route.fetch()
        expect(response.status()).toBe(200)
        await route.abort('failed')
        return
      }
    }
    await route.continue()
  })
  expect(await page.evaluate((id) => labSync.flush(id), workout.profile)).toEqual({
    sent: 0,
    failed: 1,
  })
  const ack = page.waitForResponse(
    (r) => r.url().endsWith('/account') && r.request().postDataJSON().type === 'recordWorkout',
  )
  await page.reload()
  expect((await ack).status()).toBe(200)
  expect(keys).toHaveLength(2)
  expect(keys[0]).toBe(keys[1])
  const second = await browser.newPage()
  try {
    await second.goto(origin)
    await second.getByText('Entrar al laboratorio').waitFor()
    await second.addScriptTag({ content })
    const history = await second.evaluate(() => labSync.anotherDevice())
    expect(history).toHaveLength(1)
    expect(history![0]).toMatchObject({
      profileId: workout.profile,
      complete: true,
      minutes: 10,
      activeMs: workout.ms,
    })
    expect(history![0].recordedReps).toBe(history![0].coachedReps - 2)

    const profile = await second.evaluate(() => labSync.saveConflictingClosure())
    const attempts: string[] = []
    second.on('request', request => {
      if (!request.url().endsWith('/account') || request.method() !== 'POST') return
      const command = request.postDataJSON()
      if (command.type === 'recordWorkout') attempts.push(command.idempotencyKey)
    })
    const rejection = second.waitForResponse(response => response.url().endsWith('/account') &&
      response.request().method() === 'POST' && response.request().postDataJSON().type === 'recordWorkout')
    await second.evaluate(id => labSync.flush(id), profile)
    const response = await rejection
    expect(response.status()).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'workout-closure-conflict' })
    await second.reload()
    await expect(second.getByText('Quedó un entrenamiento en este dispositivo que el servidor no pudo aceptar.')).toBeVisible()
    expect(attempts).toHaveLength(1)
    await second.addScriptTag({ content })
    expect(await second.evaluate(id => labSync.localClosures(id), profile)).toHaveLength(1)
    expect(await second.evaluate(() => labSync.history())).toEqual(history)
    await second.getByRole('button', { name: 'Progreso', exact: true }).click()
    await second.getByText('Línea de tiempo', { exact: true }).click()
    const timeline = second.getByRole('list', { name: 'Historial de progreso' })
    const comparison = timeline.getByRole('listitem').filter({ hasText: 'Pendiente de revisión' })
    await expect(comparison).toContainText('En este dispositivo: 2 min')
    await expect(comparison).toContainText('Aceptado en tu cuenta: Sesión completada, 10 min')
    await expect(timeline).not.toContainText(/Prueba local|Otro cierre local/)
    expect(attempts).toHaveLength(1)
  } finally {
    await second.close()
  }
})
