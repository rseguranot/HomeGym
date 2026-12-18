import { expect, test } from '@playwright/test'

test.use({ trace: 'retain-on-failure' })

test('un ánimo por familiar se puede cambiar y quitar sin alterar los demás', async ({ page }) => {
  const startup: string[] = []
  page.on('response', response => {
    const kind = response.request().resourceType()
    if (kind === 'document' || kind === 'script') startup.push(`${response.status()} ${new URL(response.url()).pathname}`)
  })
  page.on('requestfailed', request => {
    const kind = request.resourceType()
    if (kind === 'document' || kind === 'script') startup.push(`Solicitud fallida: ${new URL(request.url()).pathname}`)
  })
  page.on('pageerror', error => startup.push(`${error.name}: ${error.message}`))
  const response = await page.goto('/simulador/')
  expect(response?.status()).toBe(200)
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const message = (name: string) => app.getByRole('region', { name }).getByRole('status')
  try {
    await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click({ timeout: 25_000 })
  } catch (error) {
    const mount = await page.locator('#sim').count()
    const phone = await page.locator('iframe[title="HomeGym"]').count()
    throw new Error(`No abrió el simulador: raíz=${mount}, marco=${phone}. ${startup.join(' | ')}`, { cause: error })
  }
  await button('Aceptar mi plan').click()
  await button('Familia').click()
  await button('Animar a Luis').click()
  await button('¡Buen trabajo!').click()
  await button('Animar a Carla').click()
  await button('Aplausos').click()
  await page.reload()
  await button('Familia').click()
  await expect(message('Luis')).toContainText('¡Buen trabajo!')
  await expect(message('Carla')).toContainText('👏')
  await button('Cambiar ánimo para Luis').click()
  await button('Fuerza').click()
  await expect(message('Luis')).toContainText('💪')
  await button('Cambiar ánimo para Luis').click()
  await button('Quitar ánimo').click()
  await expect(button('Animar a Luis')).toBeVisible()
  await expect(message('Carla')).toContainText('👏')
})
