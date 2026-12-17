import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Progreso conserva las 35 comidas y una sesión al descansar de lunes a miércoles y recargar', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const remaining = /^0 de 1 (?:sesión completada|sesiones completadas)$/

  async function checkProgress(sessions: string | RegExp) {
    await button('Progreso').click()
    await expect(app.getByText(sessions, { exact: true })).toBeVisible()
    await expect(app.getByText('0 de 35 comidas registradas', { exact: true })).toBeVisible()
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana', exact: true }).click()
  await button('Aceptar mi plan').click()
  await checkProgress('0 de 3 sesiones completadas')

  await button('Inicio').click()
  await app.getByRole('button', { name: /^lunes\D+14\b/i }).click()
  await button('Programar descanso').click()
  const dialog = app.getByRole('dialog', { name: 'Descansos programados', exact: true })
  await expect(dialog.getByLabel('Desde', { exact: true })).toHaveValue('2026-12-14')
  await dialog.getByLabel('Hasta', { exact: true }).fill('2026-12-16')
  await dialog.getByRole('button', { name: 'Guardar descanso', exact: true }).click()
  await expect(button('Editar descanso')).toBeVisible()
  await checkProgress(remaining)

  await page.reload()
  await checkProgress(remaining)
})

test('una semana de viaje conserva el menú sin ofrecer entrenamientos', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Programar descanso').click()
  const dialog = app.getByRole('dialog')
  await dialog.getByLabel('Hasta', { exact: true }).fill('2026-12-27')
  await dialog.getByLabel('Desde', { exact: true }).fill('2026-12-21')
  await button('Guardar descanso').click()
  await expect(dialog).toHaveCount(0)
  await button('Progreso').click()
  await button('Preparar próxima semana').click()
  await expect(dialog).toContainText('libre de entrenamientos')
  await expect(dialog.getByText(/· Descanso$/)).toHaveCount(7)
  await expect(dialog.getByRole('button', { name: /^Probar/ })).toHaveCount(0)
  await button('Activar próxima semana').click()
  await expect(dialog).toHaveCount(0)
  await button('Progreso').click()
  await expect(app.getByText('Semana sin entrenamientos previstos')).toBeVisible()
  await expect(app.getByText('0 de 35 comidas registradas', { exact: true })).toBeVisible()
})
