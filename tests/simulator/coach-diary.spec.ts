import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Sofía recuerda el desayuno confirmado de Ana tras recargar y deja de mostrarlo al eliminarlo', async ({ page }) => {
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

  await page.reload()
  await ask(true)
  await button('Alimentación').click()
  await breakfast.click()
  await button('Eliminar comida').click()
  await button('Confirmar eliminación').click()
  await expect(diary).toHaveCount(0)
  await ask(false)
})
