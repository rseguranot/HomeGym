import { expect, test, type FrameLocator, type Page } from '@playwright/test'

async function expectLabEntry(app: Page | FrameLocator) {
  const account = app.getByRole('combobox', { name: 'Cuenta simulada', exact: true })
  await expect(account).toBeVisible()
  await account.selectOption('lab-ana')
  await expect(account).toHaveValue('lab-ana')
  await expect(app.getByRole('button', { name: 'Entrar al laboratorio', exact: true })).toBeEnabled()
  await expect(app.getByText('Continuar con Google', { exact: true })).toHaveCount(0)
}

test('el laboratorio ofrece cuentas ficticias en la vista directa y en el simulador', async ({ page }) => {
  await page.goto('/')
  await expectLabEntry(page)

  await page.goto('/simulador/')
  await expectLabEntry(page.frameLocator('iframe[title="HomeGym"]'))
})
