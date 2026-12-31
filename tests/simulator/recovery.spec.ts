import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Ana puede omitir y luego recuperar el domingo la sesión del lunes sin alterar los totales', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T06:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const calendar = app.locator('.calendar')
  const monday = calendar.getByRole('button', { name: /^lunes\D+14\b/i })
  const sunday = calendar.getByRole('button', { name: /^domingo\D+20\b/i })
  const dialog = app.getByRole('dialog', { name: 'Recuperar sesión', exact: true })
  const rest = app.getByRole('heading', { name: 'Día de descanso', exact: true })

  async function openRecovery() {
    await button('Recuperar sesión').click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(/lunes\D+14\b/i)
    await expect(dialog).toContainText(/domingo\D+20\b.*7:30 AM/i)
  }

  async function checkWorkout() {
    await expect(app.getByRole('heading', { name: 'Fuerza de cuerpo completo' })).toBeVisible()
    await expect(app.getByText(/^20 minutos · 7:30 AM · /)).toBeVisible()
    await expect(button('Empezar entrenamiento')).toBeEnabled()
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await monday.click()
  await button('Entrenamiento').click()
  await openRecovery()
  await dialog.getByRole('button', { name: 'Omitir', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(monday).toHaveAttribute('aria-pressed', 'true')
  await checkWorkout()
  await sunday.click()
  await expect(rest).toBeVisible()

  await monday.click()
  await openRecovery()
  await dialog.getByRole('button', { name: 'Confirmar cambio', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(sunday).toHaveAttribute('aria-pressed', 'true')
  await checkWorkout()

  await page.reload()
  await sunday.click()
  await button('Entrenamiento').click()
  await checkWorkout()
  await monday.click()
  await expect(rest).toBeVisible()
  await expect(button('Empezar entrenamiento')).toHaveCount(0)
  await button('Progreso').click()
  await expect(app.getByRole('heading', { name: '3 sesiones previstas', exact: true })).toBeVisible()
  await expect(app.getByText('0 de 35 comidas registradas', { exact: true })).toBeVisible()
})

test('la pestaña que conserva la fecha anterior no inicia la sesión movida', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T06:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Recuperar sesión').click()
  const stale = await context.newPage()
  await stale.goto('/')
  await stale.getByRole('button', { name: /^lunes\D+14\b/i }).click()
  await stale.getByRole('button', { name: 'Entrenamiento', exact: true }).click()
  const start = stale.getByRole('button', { name: 'Empezar entrenamiento' })
  await expect(start).toBeEnabled()
  await button('Confirmar cambio').click()
  await expect(app.getByRole('dialog')).toHaveCount(0)
  await start.click()
  await expect(stale.getByText(/El calendario cambió/)).toBeVisible()
  await expect(stale.getByRole('dialog')).toHaveCount(0)
})
