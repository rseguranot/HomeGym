import { expect, test } from '@playwright/test'
import sharp from 'sharp'

test('Ana conserva la comparación de Progreso al guardar y quitar la foto de perfil', async ({ page }) => {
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
  const savedDate = photos.getByRole('combobox', { name: 'Segunda fecha' }).locator('option[value="2026-12-10"]')
  await add.click()
  await expect(add).toBeDisabled()
  await expect(photos.getByRole('combobox', { name: 'Segunda fecha' })).toHaveValue('2026-12-10')
  await photos.getByRole('button', { name: 'Comparar', exact: true }).click()
  await expect(photos.getByText(/Comparas las fotos del 3 de diciembre y del 10 de diciembre/)).toBeVisible()
  await photos.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await expect(photos).toHaveCount(0)
  await expect(app.getByRole('region', { name: 'Peso y medidas', exact: true })).toHaveCount(1)

  await button('Mi perfil').click()
  const profile = app.getByRole('dialog', { name: 'Mi perfil', exact: true })
  const avatar = profile.getByRole('img', { name: 'Foto de perfil', exact: true })
  const avatarFile = await sharp({ create: { width: 64, height: 96, channels: 3, background: '#a8bd6f' } })
    .jpeg().toBuffer()
  await profile.getByLabel('Foto de perfil', { exact: true }).setInputFiles({
    name: 'perfil-ficticio.jpg', mimeType: 'image/jpeg', buffer: avatarFile,
  })
  await expect(avatar).toHaveAttribute('src', /^data:image\/jpeg;base64,/)
  await expect.poll(() => avatar.evaluate((photo: HTMLImageElement) => [photo.naturalWidth, photo.naturalHeight]))
    .toEqual([64, 64])
  await profile.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await button('Fotos de Progreso').click()
  await expect(savedDate).toHaveCount(1)
  await expect(photos.getByRole('img').first()).toHaveAttribute('src', '/media/progreso-ejemplo.webp')

  await page.reload()
  await button('Mi perfil').click()
  await expect(avatar).toBeVisible()
  await button('Quitar foto').click()
  await expect(avatar).toHaveCount(0)
  await profile.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await button('Progreso').click()
  await button('Fotos de Progreso').click()
  await expect(savedDate).toHaveCount(1)
  await expect(add).toBeDisabled()
})
