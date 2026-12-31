import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
import { delayReads } from './delayed-reads'
declare const labSync: typeof import('../integration/sync-lab')
test('recupera la respuesta perdida y conserva un cierre rechazado al recargar', async ({
  browser,
  page,
  context,
  browserName,
}) => {
  test.setTimeout(120_000)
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

    await test.step('Un cierre sin red aparece en el historial abierto después de avanzar desde otro equipo', async () => {
      await page.addScriptTag({ content })
      const later = await page.evaluate(() => labSync.nextWorkout())
      await context.setOffline(true)
      try {
        await page.evaluate(session => labSync.finish(session), later)
        const nextWeek = second.getByRole('dialog', { name: 'Próxima semana', exact: true })
        await second.getByRole('button', { name: 'Preparar próxima semana', exact: true }).click()
        await nextWeek.getByRole('button', { name: 'Activar próxima semana', exact: true }).click()
        await expect(nextWeek).toHaveCount(0)
        await second.getByRole('button', { name: 'Progreso', exact: true }).click()
        const current = second.getByText('0 de 3 sesiones completadas', { exact: true })
        await expect(current).toBeVisible()
        const index = second.locator('details').filter({ has: second.getByText('Semanas anteriores', { exact: true }) })
        await index.getByText('Semanas anteriores', { exact: true }).click()
        const archived = index.locator(':scope > details')
        await expect(archived).toHaveCount(1)
        await archived.locator('summary').click()
        const completed = archived.getByText(/· Completado$/)
        await expect(completed).toHaveCount(1)
        const timelinePanel = second.locator('details').filter({ has: second.getByText('Línea de tiempo', { exact: true }) })
        await timelinePanel.locator('summary').click()
        const timeline = timelinePanel.getByRole('list', { name: 'Historial de progreso' })
        const timelineClosures = timeline.getByText('Sesión completada', { exact: true })
        await expect(timelineClosures).toHaveCount(1)
        const reads = await delayReads(second, origin, ['weekHistory', 'progressTimeline'])
        try {
          await reads.start()
          const delivered = page.waitForResponse(response =>
            response.url() === origin + '/account' && response.request().method() === 'POST' &&
            response.request().postDataJSON().report?.workoutId === later.workoutId)
          await context.setOffline(false)
          await page.evaluate(id => labSync.flush(id), later.profile)
          expect((await delivered).status()).toBe(200)
          await expect(completed).toHaveCount(1)
          await second.evaluate(() => window.dispatchEvent(new Event('online')))
          await expect(completed).toHaveCount(2)
          await expect(timelineClosures).toHaveCount(2)
          expect(reads.counts.get('weekHistory')).toBe(2)
          expect(reads.counts.get('progressTimeline')).toBe(2)
        } finally {
          await reads.finish()
        }
        await expect(completed).toHaveCount(2)
        await expect(timelineClosures).toHaveCount(2)
        await expect(timelinePanel).toHaveAttribute('open', '')
        await expect(archived).toHaveAttribute('open', '')
        await expect(current).toBeVisible()
        const updated = await second.evaluate(() => labSync.history())
        expect(updated).toHaveLength(2)
        expect(updated!.find(row => row.workoutId === later.workoutId)).toMatchObject({
          scheduledDate: later.date, complete: true,
        })
        const own = await second.evaluate(() => labSync.nextWorkout())
        let release!: () => void
        const pausedUpload = new Promise<void>(resolve => { release = resolve })
        let uploading!: () => void
        const uploadStarted = new Promise<void>(resolve => { uploading = resolve })
        const intercept = async (route: import('@playwright/test').Route) => {
          const command = route.request().postDataJSON()
          if (command.type === 'recordWorkout' && command.report.workoutId === own.workoutId) {
            uploading()
            await pausedUpload
          }
          await route.continue()
        }
        await second.route('**/account', intercept)
        try {
          await second.context().setOffline(true)
          await second.evaluate(session => labSync.finish(session), own)
          const beforeCommit = second.waitForResponse(r => r.url() === origin + '/account' &&
            r.request().method() === 'POST' && r.request().postDataJSON().type === 'progressTimeline')
          await second.context().setOffline(false)
          await uploadStarted
          expect((await beforeCommit).status()).toBe(200)
          await expect(timelineClosures).toHaveCount(2)
          release()
          await expect(timelineClosures).toHaveCount(3)
          await expect(timelinePanel).toHaveAttribute('open', '')
          const ownHistory = await second.evaluate(() => labSync.history())
          expect(ownHistory?.filter(row => row.workoutId === own.workoutId)).toHaveLength(1)
        } finally {
          release()
          await second.context().setOffline(false)
          await second.unroute('**/account', intercept)
        }
      } finally {
        await context.setOffline(false)
      }
    })
  } finally {
    await second.close()
  }
})
