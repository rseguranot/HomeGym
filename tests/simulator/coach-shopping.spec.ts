import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Sofía descuenta la despensa de Ana y conserva la lista pendiente tras recargar', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const shopping = app.getByRole('dialog', { name: 'Compras' })
  const rows = shopping.getByRole('group', { name: 'Cantidades por ingrediente' }).locator('summary')
  const avocado = rows.first()
  const pantry = shopping.getByLabel('Despensa de aguacate (g)', { exact: true })

  async function ask(grams: number) {
    await button('Hablar con Sofía').click()
    const chat = app.getByRole('dialog')
    await chat.getByLabel('Pregunta sobre tu plan').fill('¿Qué me falta comprar?')
    await button('Consultar').click()
    const reply = chat.getByRole('status')
    if (grams) {
      await expect(reply).toContainText('Te falta comprar aguacate · ' + grams + ' g')
    } else {
      await expect(reply).toContainText('Te falta comprar ají cubanela · 90 g')
      await expect(reply).not.toContainText(/aguacate/i)
    }
    await button('Cerrar').click()
  }

  async function savePantry(grams: number, remaining: string) {
    await button('Compras').click()
    await avocado.click()
    await pantry.fill(String(grams))
    await button('Guardar y recalcular').click()
    await expect(shopping.getByRole('status')).toContainText('Compras guardadas')
    await expect(avocado.locator('span')).toHaveText(remaining)
    await button('Cerrar').click()
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Alimentación').click()
  await button('Confirmar porciones').click()
  await expect(app.getByRole('combobox', { name: 'Período del menú' })).toHaveValue('7')
  await button('Compras').click()
  await expect(avocado.locator('strong')).toHaveText('aguacate')
  await expect(avocado.locator('span')).toHaveText('240 g')
  await expect(rows.nth(1).locator('strong')).toHaveText('ají cubanela')
  await expect(rows.nth(1).locator('span')).toHaveText('90 g')
  await button('Cerrar').click()
  await ask(240)

  await savePantry(40, '200 g')
  await ask(200)
  await savePantry(240, 'Completo')
  await ask(0)

  await page.reload()
  await ask(0)
  await button('Alimentación').click()
  await button('Compras').click()
  await expect(avocado.locator('span')).toHaveText('Completo')
  await avocado.click()
  await expect(pantry).toHaveValue('240')
})
