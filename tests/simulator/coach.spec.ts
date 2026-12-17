import { test, expect } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('el coach local distingue el día consultado, el resumen, las comidas y una molestia', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T16:00:00Z'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const calendar = app.locator('.calendar')
  await page.getByRole('button', { name:'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await calendar.getByRole('button', { name: /^martes\D+15\b/i }).click()
  await button('Hablar con Sofía').click()
  const dialog = app.getByRole('dialog')
  const field = dialog.getByLabel('Pregunta sobre tu plan')
  const reply = dialog.getByRole('status')
  async function ask(text: string, result: RegExp) {
    await field.fill(text)
    await button('Consultar').click()
    await expect(reply).toHaveText(result)
  }
  async function askTuesdaySnack(text: string, time: 'mañana' | 'tarde') {
    await ask(text, /Menú del martes\D+15(?: de)? dic/i)
    await expect(reply).toContainText('Merienda de la ' + time + ' ·')
    await expect(reply).not.toContainText(time === 'mañana' ? 'Merienda de la tarde' : 'Merienda de la mañana')
  }
  await ask('¿Qué rutina me toca?', /martes.*descanso/)
  await ask('¿Qué me toca hoy?', /lunes.*07:30/)
  await ask('¿Cómo voy esta semana?', /0 de 3 sesiones completadas.*0 de 35 comidas registradas/)
  await ask('¿Qué hay de cena?', /martes.*Cena/)
  await askTuesdaySnack('¿Qué tenemos de merienda de la mañana?', 'mañana')
  await askTuesdaySnack('¿Qué toca de merienda en la tarde?', 'tarde')
  await ask('¿Cuándo descanso?', /martes.*jueves/)
  await ask('Me duele al entrenar', /molestia/)
  await ask('¿Cuántas libras voy a bajar?', /Puedes preguntarme/)
  await button('Cerrar').click()
  await button('Hablar con Sofía').click()
  await expect(field).toHaveValue('')
  await button('Cerrar').click()

  const monday = calendar.getByRole('button', { name: /^lunes\D+14\b/i })
  await monday.click()
  await expect(monday).toHaveAttribute('aria-pressed', 'true')
  await button('Hablar con Sofía').click()
  await askTuesdaySnack('¿Qué hay de merienda mañana por la mañana?', 'mañana')
})
