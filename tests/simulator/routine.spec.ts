import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Ana conserva la rutina de piernas de Sofía solo después de iniciarla y puede reanudarla', async ({ page }) => {
  await page.addInitScript(() => {
    for (const key of ['AudioContext', 'webkitAudioContext', 'speechSynthesis', 'SpeechSynthesisUtterance']) {
      Object.defineProperty(window, key, { value: undefined })
    }
  })
  await page.clock.install({ time: new Date('2026-12-14T08:00:00-04:00') })
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string | RegExp) => app.getByRole('button', { name, exact: true })
  const monday = button(/^lunes\D+14\b/i)
  const focus = app.getByText('Enfoque en piernas', { exact: true })
  const exercises = app.getByText(/^\d+\.\s+/)
  const player = app.getByRole('dialog', { name: 'Entrenamiento guiado' })

  async function reviewLegs(original: string[]) {
    await button('Inicio').click()
    await button('Hablar con Sofía').click()
    const chat = app.getByRole('dialog')
    await chat.getByLabel('Pregunta sobre tu plan').fill('Hoy quiero piernas veinte minutos sin equipo')
    await button('Consultar').click()
    await expect(chat.getByRole('status')).toContainText(/Enfoque en piernas.*20 minutos sin equipo/)
    await button('Revisar en Entrenamiento').click()
    await expect(button('Entrenamiento')).toHaveAttribute('aria-current', 'page')
    await expect(monday).toHaveAttribute('aria-pressed', 'true')
    await expect(button('Empezar entrenamiento')).toBeEnabled()
    await expect(focus).toBeVisible()
    await expect(app.getByText(/^20 minutos · 07:30 · /)).toBeVisible()
    await expect(exercises.first()).toBeVisible()
    await expect(exercises).not.toHaveText(original)
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Entrenamiento').click()
  await expect(monday).toHaveAttribute('aria-pressed', 'true')
  await expect(button('Empezar entrenamiento')).toBeEnabled()
  await expect(exercises.first()).toBeVisible()
  const original = await exercises.allTextContents()
  await reviewLegs(original)

  await page.reload()
  await button('Entrenamiento').click()
  await expect(monday).toHaveAttribute('aria-pressed', 'true')
  await expect(button('Empezar entrenamiento')).toBeEnabled()
  await expect(exercises).toHaveText(original)
  await expect(focus).toHaveCount(0)

  await reviewLegs(original)
  const proposed = await exercises.allTextContents()
  await button('Empezar entrenamiento').click()
  await button('Pausar').click()
  await expect(button('Reanudar')).toBeEnabled()
  await button('Guardar y salir').click()
  await expect(button('Abrir sesión')).toBeEnabled()

  await page.reload()
  await button('Entrenamiento').click()
  await expect(monday).toHaveAttribute('aria-pressed', 'true')
  await expect(button('Abrir sesión')).toBeEnabled()
  await expect(focus).toBeVisible()
  await expect(exercises).toHaveText(proposed)
  await button('Abrir sesión').click()
  await expect(player.getByText(/en pausa/i)).toBeVisible()
  await button('Reanudar').click()
  await expect(button('Pausar')).toBeVisible()
  await button('Guardar y salir').click()
})
