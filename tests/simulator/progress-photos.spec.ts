import { expect, test } from '@playwright/test'

test('Ana compara dos fechas y agrega una foto de ejemplo en Progreso', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  await page.route('**/media/progreso-ejemplo.webp', route => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aSaQAAAAASUVORK5CYII=', 'base64'),
  }))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Progreso').click()
  await button('Fotos de Progreso').click()
  const photos = app.getByRole('dialog', { name: 'Fotos de Progreso' })
  await expect(photos.getByRole('img')).toHaveCount(2)
  await expect(photos.getByRole('combobox', { name: 'Primera fecha' })).toHaveValue('2026-12-03')
  await expect(photos.getByRole('combobox', { name: 'Segunda fecha' })).toHaveValue('2026-12-17')
  await photos.getByRole('button', { name: 'Comparar', exact: true }).click()
  await expect(photos.getByText(/Comparas las fotos del 3 de diciembre y del 17 de diciembre/)).toBeVisible()

  const add = photos.getByRole('button', { name: 'Agregar foto', exact: true })
  await add.click()
  await expect(add).toBeDisabled()
  await expect(photos.getByRole('combobox', { name: 'Segunda fecha' })).toHaveValue('2026-12-10')
  await photos.getByRole('button', { name: 'Comparar', exact: true }).click()
  await expect(photos.getByText(/Comparas las fotos del 3 de diciembre y del 10 de diciembre/)).toBeVisible()
  await photos.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await expect(photos).toHaveCount(0)
  await expect(app.getByRole('region', { name: 'Peso y medidas', exact: true })).toHaveCount(1)
})
