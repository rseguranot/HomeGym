import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Sofía consulta el peso y la cintura de Ana y deja de mostrarlos al borrar el registro', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const dialog = app.getByRole('dialog')
  const journal = app.getByRole('region', { name: 'Peso y medidas', exact: true })
  const history = journal.getByText(/^Historial de peso y medidas/)
  const weight = '¿Cómo va mi peso?'
  const waist = '¿Cómo ha cambiado mi cintura?'

  async function ask(question: string, expected?: RegExp) {
    await button('Hablar con Sofía').click()
    await dialog.getByRole('textbox').fill(question)
    await button('Consultar').click()
    const reply = dialog.getByRole('status')
    // La opción de lectura aparece cuando termina la consulta, incluso si no hay datos.
    await button('Escuchar respuesta').waitFor()
    await expect(reply).toHaveText(/\S/)
    if (expected) await expect(reply).toContainText(expected)
    else await expect(reply).not.toContainText(/\b(?:160|82)\b/)
    await button('Cerrar').click()
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await ask(weight)

  await button('Progreso').click()
  await button('Registrar peso y medidas').click()
  await dialog.getByLabel('Peso (lb)', { exact: true }).fill('160')
  await dialog.getByLabel('Cintura (cm)', { exact: true }).fill('82')
  await button('Guardar registro').click()
  await expect(history).toBeVisible()
  await ask(weight, /\b160(?:[.,]0+)?\s*(?:lbs?|libras?)\b/i)
  await ask(waist, /\b82(?:[.,]0+)?\s*(?:cm|cent[íi]metros?)\b/i)

  await history.click()
  await journal.getByRole('button', { name: 'Eliminar', exact: true }).click()
  await button('Confirmar eliminación').click()
  await expect(dialog).toBeHidden()
  await expect(history).toHaveCount(0)
  await ask(weight)
  await ask(waist)
})
