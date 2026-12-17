import { test, expect, type Page } from '@playwright/test'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'
import { example } from '../domain/example'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('mover la rutina actualiza ambos calendarios e impide iniciar desde una vista vieja', async ({
  browserName, context, page, request,
}) => {
  const origin = 'http://127.0.0.1:' + (browserName === 'webkit' ? 4202 : 4201)
  const token = await request.post(origin + '/session', { headers: { origin }, data: { sub: 'lab-alex' } })
  const headers = { origin, authorization: 'Bearer ' + (await token.json()).key }
  async function send(data: AccountCommand): Promise<AccountResult> {
    const result = await request.post(origin + '/account', { headers, data })
    await expect(result).toBeOK()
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
  await expect(dialog).toContainText(/martes\D+15\b.*07:30/i)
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
  expect((await send({ type: 'reserveWorkout', scheduledDate: updated.days[1].date,
    workoutId: updated.days[1].workout!.id, revision: updated.revision,
    device: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' })).workoutReserved).toBe(true)
})
