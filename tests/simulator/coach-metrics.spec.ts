import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Sofía responde solo con las medidas de brazos y piernas que pidió Ana', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const dialog = app.getByRole('dialog')
  const journal = app.getByRole('region', { name: 'Peso y medidas', exact: true })

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Progreso').click()
  await button('Registrar peso y medidas').click()
  await dialog.getByLabel('Peso (lb)', { exact: true }).fill('160')
  await dialog.getByLabel('Cintura (cm)', { exact: true }).fill('82')
  await dialog.getByLabel('Brazos (cm)', { exact: true }).fill('32')
  await dialog.getByLabel('Piernas (cm)', { exact: true }).fill('54')
  await button('Guardar registro').click()
  await journal.getByText('Historial de peso y medidas (1)', { exact: true }).click()
  for (const value of ['160 lb', '82 cm', '32 cm', '54 cm']) {
    await expect(journal).toContainText(value)
  }

  await button('Hablar con Sofía').click()
  await dialog.getByRole('textbox').fill('¿Cómo van mis brazos y piernas?')
  await button('Consultar').click()
  await button('Escuchar respuesta').waitFor()
  const reply = dialog.getByRole('status')
  await expect(reply).not.toContainText(/\b(?:peso|cintura|160|82|lbs?|libras?|kg|kilogramos?)\b/i)

  // Las fechas de la bitácora también contienen números. Contar solo las medidas.
  const values = (await reply.innerText()).matchAll(/\b(\d+(?:[.,]\d+)?)\s*(?:cm|cent[íi]metros?)\b/gi)
  const centimeters = Array.from(values, match => Number(match[1].replace(',', '.')))
  expect(centimeters.sort((a, b) => a - b)).toEqual([32, 54])

  await dialog.getByRole('textbox').fill('¿Cuánto pesaré en seis meses?')
  await button('Consultar').click()
  await expect(reply).toContainText('Todavía no hay una estimación de peso a tres o seis meses')
  await expect(reply).not.toContainText('160 lb')
  await dialog.getByRole('textbox').fill('¿Cómo va mi peso?')
  await button('Consultar').click()
  await expect(reply).toContainText('160 lb')
})
