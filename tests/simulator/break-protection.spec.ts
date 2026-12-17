import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('el descanso respeta la sesión pausada de Ana y permite elegir solo el miércoles', async ({ page }) => {
  await page.addInitScript(() => {
    for (const key of ['AudioContext', 'webkitAudioContext', 'speechSynthesis', 'SpeechSynthesisUtterance']) {
      Object.defineProperty(window, key, { value: undefined })
    }
  })
  await page.clock.install({ time: new Date('2026-12-14T08:00:00-04:00') })
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const calendar = app.locator('.calendar')
  const monday = calendar.getByRole('button', { name: /^lunes\D+14\b/i })
  const tuesday = calendar.getByRole('button', { name: /^martes\D+15\b/i })
  const wednesday = calendar.getByRole('button', { name: /^miércoles\D+16\b/i })
  const dialog = app.getByRole('dialog', { name: 'Descansos programados' })
  const from = dialog.getByLabel('Desde', { exact: true })
  const through = dialog.getByLabel('Hasta', { exact: true })

  async function checkUnchangedDays() {
    await expect(monday).toHaveAttribute('aria-pressed', 'true')
    await expect(button('Abrir sesión')).toBeEnabled()
    await expect(button('Programar descanso')).toBeEnabled()
    // El martes ya era libre. Si se aplicó parte del rango, aparecería como descanso programado.
    await tuesday.click()
    await expect(app.getByRole('heading', { name: 'Día de descanso', exact: true })).toBeVisible()
    await wednesday.click()
    await expect(button('Empezar entrenamiento')).toBeEnabled()
    await expect(button('Programar descanso')).toBeEnabled()
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Entrenamiento').click()
  await expect(monday).toHaveAttribute('aria-pressed', 'true')
  await button('Empezar entrenamiento').click()
  await button('Pausar').click()
  await expect(button('Reanudar')).toBeEnabled()
  await button('Guardar y salir').click()
  await expect(button('Abrir sesión')).toBeEnabled()

  await button('Programar descanso').click()
  await expect(from).toHaveValue('2026-12-14')
  await through.fill('2026-12-16')
  await button('Guardar descanso').click()
  await expect(dialog.getByRole('alert')).toContainText('ya tiene actividad')
  await button('Cerrar').click()
  await checkUnchangedDays()

  await page.reload()
  await button('Entrenamiento').click()
  await checkUnchangedDays()
  await button('Programar descanso').click()
  await expect(from).toHaveValue('2026-12-16')
  await expect(through).toHaveValue('2026-12-16')
  await button('Guardar descanso').click()
  await expect(button('Editar descanso')).toBeVisible()
  await expect(app.getByRole('heading', { name: 'Descanso programado', exact: true })).toBeVisible()
  await button('Hablar con Sofía').click()
  const chat = app.getByRole('dialog')
  await chat.getByLabel('Pregunta sobre tu plan').fill('¿Qué días descanso esta semana?')
  await button('Consultar').click()
  await expect(chat.getByRole('status')).toContainText(/Días libres.*martes.*Descansos programados esta semana · miércoles,? 16 dic/)
  await button('Cerrar').click()
  await monday.click()
  await button('Abrir sesión').click()
  await expect(button('Reanudar')).toBeEnabled()
})
