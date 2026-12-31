import { test, expect, type Page } from '@playwright/test'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'
import { example } from '../domain/example'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('mover la rutina invalida la vista vieja y el inicio reserva un solo dispositivo', async ({
  browser, browserName, context, page, request,
}) => {
  const origin = 'http://127.0.0.1:' + (browserName === 'webkit' ? 4202 : 4201)
  const token = await request.post(origin + '/session', { headers: { origin }, data: { sub: 'lab-alex' } })
  expect(token.ok(), 'Sesión del laboratorio').toBe(true)
  const headers = { origin, authorization: 'Bearer ' + (await token.json()).key }
  async function send(data: AccountCommand): Promise<AccountResult> {
    const result = await request.post(origin + '/account', { headers, data })
    expect(result.ok(), data.type).toBe(true)
    return result.json()
  }
  await send({ type: 'createFamily', name: 'Colinas', household: 'Casa' })
  const draft = await send({ type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
    action: { type: 'generate', answers: example } })
  const first = (await send({ type: 'planner', revision: draft.view.snapshot!.revision,
    action: { type: 'accept' } })).view.snapshot!
  const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
  const monday = (p: Page) => p.locator('.calendar').getByRole('button', { name: /^lunes\D+14\b/i })
  const tuesday = (p: Page) => p.locator('.calendar').getByRole('button', { name: /^martes\D+15\b/i })
  await context.addInitScript(() => {
    for (const key of ['AudioContext', 'webkitAudioContext', 'speechSynthesis', 'SpeechSynthesisUtterance'])
      Object.defineProperty(window, key, { value: undefined })
  })
  const stale = await context.newPage()
  await page.clock.setFixedTime(new Date('2026-12-15T06:00:00-04:00'))
  for (const p of [page, stale]) {
    await p.goto(origin)
    await button(p, 'Entrar al laboratorio').click()
    await monday(p).click()
    await button(p, 'Entrenamiento').click()
    await expect(button(p, 'Empezar entrenamiento')).toBeEnabled()
  }
  await button(page, 'Recuperar sesión').click()
  const dialog = page.getByRole('dialog', { name: 'Recuperar sesión' })
  await expect(dialog).toContainText(/martes\D+15\b.*7:30 AM/i)
  await button(page, 'Omitir').click()
  expect((await send({ type: 'view' })).view.snapshot).toEqual(first)
  await button(page, 'Recuperar sesión').click()
  await button(page, 'Confirmar cambio').click()
  await expect(tuesday(page)).toHaveAttribute('aria-pressed', 'true')
  await button(stale, 'Empezar entrenamiento').click()
  await expect(stale.getByText(/El calendario cambió/)).toBeVisible()
  await expect(stale.getByRole('dialog')).toHaveCount(0)
  await stale.reload()
  await monday(stale).click()
  await button(stale, 'Entrenamiento').click()
  await expect(stale.getByRole('heading', { name: 'Día de descanso' })).toBeVisible()
  await tuesday(stale).click()
  await expect(button(stale, 'Empezar entrenamiento')).toBeEnabled()
  const updated = (await send({ type: 'view' })).view.snapshot!.active!
  expect(updated.days[1].workout).toEqual(first.active!.days[0].workout)
  expect(updated.days.map(d => d.meals)).toEqual(first.active!.days.map(d => d.meals))
  const player = stale.getByRole('dialog', { name: 'Entrenamiento guiado' })
  const reservation = stale.waitForRequest(req => req.url() === origin + '/account' &&
    req.method() === 'POST' && req.postDataJSON().type === 'reserveWorkout')
  await button(stale, 'Empezar entrenamiento').click()
  const firstStart = (await reservation).postDataJSON()
  expect(firstStart).toMatchObject({
    type: 'reserveWorkout', starting: true, scheduledDate: updated.days[1].date,
    workoutId: updated.days[1].workout!.id, revision: updated.revision,
  })
  await expect(button(stale, 'Pausar')).toBeVisible()
  const independent = await browser.newContext()
  try {
    // La reserva debe seguir vigente mientras el primer dispositivo pierde la red.
    await context.setOffline(true)
    expect(await stale.evaluate(() => navigator.onLine)).toBe(false)
    const other = await independent.newPage()
    await other.clock.setFixedTime(new Date('2026-12-15T06:00:00-04:00'))
    await other.goto(origin)
    expect(await other.evaluate(() => navigator.onLine)).toBe(true)
    await other.getByLabel('Cuenta simulada').selectOption('lab-alex')
    await button(other, 'Entrar al laboratorio').click()
    await tuesday(other).click()
    await button(other, 'Entrenamiento').click()
    const denied = other.waitForResponse(response => response.url() === origin + '/account' &&
      response.request().method() === 'POST' && response.request().postDataJSON()?.type === 'reserveWorkout')
    await button(other, 'Empezar entrenamiento').click()
    const rejection = await denied
    expect(rejection.status()).toBe(409)
    const secondStart = rejection.request().postDataJSON()
    expect(secondStart).toMatchObject({ scheduledDate: updated.days[1].date, workoutId: firstStart.workoutId })
    expect(secondStart.device).not.toBe(firstStart.device)
    await expect(other.getByText(/Ya hay una sesión de esta rutina en otro dispositivo/)).toBeVisible()
    await expect(other.getByRole('dialog', { name: 'Entrenamiento guiado' })).toHaveCount(0)
    await expect(player).toBeVisible()

    await stale.bringToFront()
    await button(stale, 'Terminar entrenamiento').click()
    await button(stale, 'Confirmar').click()
    await player.getByRole('radio', { name: 'Adecuada' }).check()
    await player.getByRole('group', { name: /Te faltó tiempo/ }).getByRole('radio', { name: 'Sí' }).check()
    await player.getByLabel('¿Cómo te sentiste?').fill('Prueba de viaje')
    await button(stale, 'Guardar valoración').click()
    await button(stale, 'Cerrar resumen').click()
    expect((await send({ type: 'workoutHistory' })).workouts).toEqual([])
    const conflict = await request.post(origin + '/account', { headers, data: {
      type: 'planner', revision: first.revision + 1,
      action: { type: 'trainingBreak', paused: true, from: updated.days[1].date, through: updated.days[2].date },
    } })
    expect(conflict.status()).toBe(409)
    expect((await send({ type: 'view' })).view.snapshot!.active).toEqual(updated)
  } finally {
    await Promise.all([context.setOffline(false), independent.close()])
  }
  await expect.poll(async () => (await send({ type: 'workoutHistory' })).workouts).toMatchObject([{
    scheduledDate: updated.days[1].date, workoutId: updated.days[1].workout!.id, complete: false,
  }])
  await stale.reload()
  await expect(button(stale, 'Entrenamiento')).toBeVisible()
  expect((await send({ type: 'workoutHistory' })).workouts).toHaveLength(1)
})
