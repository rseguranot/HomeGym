import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Ana aumenta el descanso sin acortar ni mover las sesiones tras dos cierres por dificultad', async ({ page }) => {
  await page.addInitScript(() => {
    for (const key of ['AudioContext', 'webkitAudioContext', 'speechSynthesis', 'SpeechSynthesisUtterance']) {
      Object.defineProperty(window, key, { value: undefined })
    }
  })
  await page.clock.install({ time: new Date('2026-12-14T08:00:00-04:00') })
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string | RegExp) => app.getByRole('button', { name, exact: true })
  const player = app.getByRole('dialog', { name: 'Entrenamiento guiado' })
  const schedule = app.getByText(/^20 minutos · 7:30 AM · /)
  const preview = app.getByRole('dialog', { name: 'Próxima semana' })
  const offer = preview.getByRole('button', { name: 'Probar más descanso', exact: true })
  const undo = preview.getByRole('button', { name: 'Volver al ritmo habitual', exact: true })
  const rest = 'Más descanso · 24 s de ejercicio y 36 s de descanso'

  async function finishEarly() {
    await expect(schedule).toBeVisible()
    await button('Empezar entrenamiento').click()
    await expect(button('Pausar')).toBeVisible()
    await page.clock.fastForward(60_000)
    await button('Terminar entrenamiento').click()
    await button('Confirmar').click()
    await player.getByRole('radio', { name: 'Muy difícil' }).check()
    await player.getByRole('group', { name: /Te faltó tiempo/ }).getByRole('radio', { name: 'No' }).check()
    const feedback = player.getByLabel('¿Cómo te sentiste?')
    await feedback.click()
    await feedback.pressSequentially('Fue intenso.')
    await button('Guardar valoración').click()
    await button('Cerrar resumen').click()
    await expect(button('Ver resultado')).toBeVisible()
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Entrenamiento').click()
  await expect(button(/^lunes\D+14\b/i)).toHaveAttribute('aria-pressed', 'true')
  await finishEarly()
  await page.clock.setSystemTime(new Date('2026-12-16T08:00:00-04:00'))
  await button(/^miércoles\D+16\b/i).click()
  await finishEarly()

  await button('Progreso').click()
  await expect(app.getByText(/2 con cierre anticipado/)).toBeVisible()
  await button('Preparar próxima semana').click()
  await offer.click()
  await expect(preview).toContainText(rest)
  await undo.click()
  await expect(offer).toBeVisible()
  await expect(preview).not.toContainText(rest)
  await offer.click()
  await expect(preview).toContainText(rest)
  await expect(preview.locator('summary').filter({ hasText: /· \d+ min ·/ })).toHaveText([
    /^lunes\D+21\b.*· 7:30 AM · 20 min ·/i,
    /^miércoles\D+23\b.*· 7:30 AM · 20 min ·/i,
    /^viernes\D+25\b.*· 7:30 AM · 20 min ·/i,
  ])
  await button('Activar próxima semana').click()
  await expect(button('Mis recordatorios')).toBeVisible()

  await page.reload()
  await button('Entrenamiento').click()
  for (const day of [/^lunes\D+21\b/i, /^miércoles\D+23\b/i, /^viernes\D+25\b/i]) {
    await button(day).click()
    await expect(button(day)).toHaveAttribute('aria-pressed', 'true')
    await expect(schedule).toBeVisible()
    await expect(app.getByText(rest, { exact: true })).toBeVisible()
  }

  await button('Empezar entrenamiento').click()
  await expect(button('Pausar')).toBeVisible()
  await page.clock.fastForward(31_000)
  await expect(player.getByRole('progressbar', { name: 'Repeticiones guiadas' })).toHaveAttribute('aria-valuemax', '8')
  await page.clock.fastForward(24_000)
  await expect(player.getByRole('timer', { name: 'Tiempo restante' })).toHaveText(/00:3[0-6]/)
  await expect(player).toContainText('Descanso')
  await button('Pausar').click()
  await button('Guardar y salir').click()
})
