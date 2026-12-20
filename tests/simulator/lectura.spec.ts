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

test('sin red, el resumen vuelve a escuchar tras un motor que se queda pendiente', async ({ page, context }) => {
  await page.addInitScript(() => {
    let attempts = 0
    let pending = false
    let speaking = false
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class {
      constructor(public text: string) {}
    } })
    Object.defineProperty(window, 'speechSynthesis', { value: {
      get pending() { return pending },
      get speaking() { return speaking },
      getVoices: () => [{ localService: true, lang: 'es-DO' }],
      speak: (utterance: SpeechSynthesisUtterance) => {
        if (++attempts === 1) pending = true
        else {
          speaking = true
          document.body.dataset.speech = utterance.text
        }
      },
      cancel: () => {
        pending = speaking = false
        delete document.body.dataset.speech
      },
    } })
  })
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Progreso').click()
  await page.clock.install()
  await context.setOffline(true)
  await button('Escuchar resumen').click()
  await expect(button('Detener lectura')).toBeVisible()
  await page.clock.runFor(12_100)
  await expect(app.getByText(/No se pudo leer el resumen/)).toBeVisible()
  await expect(app.getByText('0 de 35 comidas registradas')).toBeVisible()
  await button('Escuchar resumen').click()
  await expect(app.locator('body')).toHaveAttribute('data-speech', /0 de 35 comidas registradas/)
  await button('Detener lectura').click()
  await expect(app.locator('body')).not.toHaveAttribute('data-speech')
})
