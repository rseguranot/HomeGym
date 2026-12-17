import { expect, test } from '@playwright/test'

for (const local of [true, false]) {
  test(local ? 'lee los datos de la semana y corta al salir' : 'conserva el texto si solo hay voces en línea', async ({ page }) => {
    await page.addInitScript((available) => {
      Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class {
        constructor(public text: string) {}
      } })
      Object.defineProperty(window, 'speechSynthesis', { value: {
        getVoices: () => [{ localService: available, lang: 'es-DO' }],
        speak: (utterance: SpeechSynthesisUtterance) => {
          document.body.dataset.speech = utterance.text
        },
        cancel: () => { delete document.body.dataset.speech },
      } })
    }, local)
    await page.goto('/simulador/')
    const app = page.frameLocator('iframe[title="HomeGym"]')
    const button = (name: string) => app.getByRole('button', { name, exact: true })
    await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
    await button('Aceptar mi plan').click()
    await button('Progreso').click()
    await button('Escuchar resumen').click()
    const body = app.locator('body')
    if (local) {
      await expect(body).toHaveAttribute('data-speech', /0 de 3 sesiones completadas.*0 de 35 comidas registradas/)
      await button('Detener lectura').click()
      await expect(body).not.toHaveAttribute('data-speech')
      await button('Escuchar resumen').click()
      await button('Inicio').click()
    } else {
      await expect(app.getByText(/No se pudo leer el resumen/)).toBeVisible()
      await expect(app.getByText('0 de 35 comidas registradas')).toBeVisible()
    }
    await expect(body).not.toHaveAttribute('data-speech')
    if (local) await button('Progreso').click()
    await button('Preparar próxima semana').click()
    const preview = app.getByRole('dialog', { name: 'Próxima semana' })
    await preview.getByRole('button', { name: 'Escuchar resumen' }).click()
    if (local) {
      await expect(body).toHaveAttribute('data-speech', /no hay valoraciones.*3 sesiones de 20 minutos/)
    } else {
      await expect(preview.getByText(/No se pudo leer el resumen/)).toBeVisible()
    }
    await preview.getByRole('button', { name: 'Cerrar', exact: true }).click()
    await expect(body).not.toHaveAttribute('data-speech')
  })
}
