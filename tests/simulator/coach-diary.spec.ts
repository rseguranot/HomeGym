import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Sofía recuerda el desayuno confirmado de Ana tras recargar y deja de mostrarlo al eliminarlo', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class {
      constructor(public text: string) {}
    } })
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [{ localService: true, lang: 'es-DO' }],
      speak: (message: SpeechSynthesisUtterance) => { document.body.dataset.speech = message.text },
      cancel: () => { delete document.body.dataset.speech },
    } })
  })
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const dialog = app.getByRole('dialog')
  const diary = app.getByRole('region', { name: 'Diario de comidas' })
  const title = 'Plato de la casa'
  const breakfast = diary.getByRole('button', { name: 'Desayuno · ' + title, exact: true })
  const empty = 'Sin comidas confirmadas'

  async function ask(hasBreakfast: boolean) {
    await button('Hablar con Sofía').click()
    await dialog.getByLabel('Pregunta sobre tu plan').fill('¿Qué comí hoy?')
    await button('Consultar').click()
    const reply = dialog.getByRole('status')
    if (hasBreakfast) {
      await expect(reply).toContainText(title)
      await expect(reply).toContainText('Desayuno')
      await expect(reply).not.toContainText(empty)
    } else {
      await expect(reply).toContainText(empty)
      await expect(reply).not.toContainText(title)
    }
    await button('Cerrar').click()
  }

  async function checkWeek(hasBreakfast: boolean) {
    const count = hasBreakfast ? /\b1 de 35 comidas registradas/ : /\b0 de 35 comidas registradas/
    const comments = ['Registraste una comida', 'un plato distinto del previsto']
    await button('Progreso').click()
    await expect(app.getByText(count)).toBeVisible()
    await button('Escuchar resumen').click()
    const body = app.locator('body')
    await expect(body).toHaveAttribute('data-speech', count)
    const speech = await body.getAttribute('data-speech')
    expect(speech).not.toContain(title)
    for (const text of comments) expect(speech?.includes(text)).toBe(hasBreakfast)
    await button('Detener lectura').click()
    for (const text of comments) {
      if (hasBreakfast) await expect(app.getByText(text)).toBeVisible()
      else await expect(app.getByText(text)).toHaveCount(0)
    }

    await button('Hablar con Sofía').click()
    await dialog.getByLabel('Pregunta sobre tu plan').fill('¿Cómo voy esta semana?')
    await button('Consultar').click()
    const reply = dialog.getByRole('status')
    await expect(reply).toContainText(count)
    for (const text of comments) {
      if (hasBreakfast) await expect(reply).toContainText(text)
      else await expect(reply).not.toContainText(text)
    }
    await button('Cerrar').click()
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Alimentación').click()
  await button('Confirmar porciones').click()
  await expect(app.getByRole('combobox', { name: 'Período del menú' })).toBeVisible()
  await ask(false)

  await button('Agregar comida').click()
  await expect(dialog.getByRole('combobox', { name: 'Turno', exact: true })).toHaveValue('Desayuno')
  // El título del diario debe distinguirse del plato sugerido por el menú.
  await dialog.getByLabel('Plato', { exact: true }).fill(title)
  await dialog.getByLabel(/Kcal estimadas/).fill('250')
  await dialog.getByLabel(/Revisé la porción/).check()
  await button('Revisar comida').click()
  await button('Confirmar comida').click()
  await expect(breakfast).toBeVisible()
  await ask(true)
  await checkWeek(true)

  await page.reload()
  await ask(true)
  await checkWeek(true)
  await button('Alimentación').click()
  await breakfast.click()
  await button('Eliminar comida').click()
  await button('Confirmar eliminación').click()
  await expect(diary).toHaveCount(0)
  await ask(false)
  await checkWeek(false)

  await page.reload()
  await checkWeek(false)
})

test('Sofía explica el desayuno del lunes según la receta de Ana sin mostrar datos del diario', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const diary = app.getByRole('region', { name: 'Diario de comidas' })
  const dialog = app.getByRole('dialog')

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Alimentación').click()
  await button('Confirmar porciones').click()
  await expect(app.getByRole('combobox', { name: 'Período del menú' })).toBeVisible()
  await expect(diary).toHaveCount(0)
  await app.getByRole('list', { name: 'Comidas del día' }).getByRole('button', { name: /^Desayuno · / }).click()
  await expect(dialog).toContainText(/Desayuno · lunes\D+14\b/i)
  const title = await dialog.getByRole('heading', { level: 2 }).textContent()
  const row = dialog.locator('.recipe-body div.row').last()
  const ingredient = await row.locator('span').textContent()
  const quantity = await row.locator('b').textContent()
  const step = await dialog.getByRole('listitem').first().textContent()
  await button('Cerrar').click()

  await button('Hablar con Sofía').click()
  await dialog.getByLabel('Pregunta sobre tu plan').fill('¿Cómo preparo el desayuno del lunes?')
  await button('Consultar').click()
  const reply = dialog.getByRole('status')
  await expect(reply).toContainText(title!)
  await expect(reply).toContainText(ingredient + ' · ' + quantity)
  await expect(reply).toContainText(step!)
  await expect(reply).not.toContainText(/diario|registrad[ao]|comidas confirmadas|kcal|calorías/i)
  await button('Cerrar').click()
  await expect(diary).toHaveCount(0)
})
