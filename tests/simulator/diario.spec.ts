import { test, expect } from '@playwright/test'

test('el diario del simulador sigue local y nunca contacta a la API de cuentas', async ({ page }) => {
  const calls: string[] = []
  page.on('request', request => {
    if (request.method() === 'POST') calls.push(request.url())
  })
  await page.clock.setFixedTime(new Date('2026-12-28T08:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Alimentación').click()
  await button('Agregar comida').click()
  await button('Confirmar porciones').click()
  const dialog = app.getByRole('dialog')
  await dialog.getByLabel(/Kcal estimadas/).fill('250')
  await dialog.getByLabel(/Revisé la porción/).check()
  await button('Revisar comida').click()
  await button('Confirmar comida').click()
  const diary = app.getByRole('region', { name: 'Diario de comidas' })
  await expect(diary).toContainText('250 kcal')
  await page.reload()
  await button('Alimentación').click()
  await expect(diary).toContainText('250 kcal')
  expect(calls).toEqual([])
})
