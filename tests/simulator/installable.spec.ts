import { expect, test } from '@playwright/test'

test('la entrada instalable recupera el borrador sin red y deja el marco fuera de su caché', async ({ page, context }) => {
  // Simula que el HTML público ya cambió y el worker todavía es de la publicación anterior.
  await context.route('**/instalar/', async route => {
    const response = await route.fetch()
    const html = await response.text()
    await route.fulfill({ response, body: html.replace('<html ', '<html data-publicacion="posterior" ') })
  }, { times: 1 })
  const response = await page.goto('/instalar/')
  expect(response?.ok()).toBe(true)
  await expect(page.locator('html')).toHaveAttribute('data-publicacion', 'posterior')
  const manifest = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(manifest).toBe('/instalar/manifest.webmanifest')
  expect(await (await context.request.get(manifest!)).json()).toMatchObject({
    id: '/instalar/', start_url: '/instalar/', scope: '/instalar/', display: 'standalone',
  })
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? ''), {
    timeout: 25_000,
  }).toMatch(/\/instalar\/sw\.js$/)
  const cachedPages = await page.evaluate(async () => {
    const name = (await caches.keys()).find(key => key.startsWith('homegym-instalar-'))!
    return (await (await caches.open(name)).keys()).map(request => new URL(request.url).pathname)
      .filter(path => path.endsWith('.html'))
  })
  expect(cachedPages).toEqual([expect.stringMatching(/^\/instalar\/app-[a-f0-9]{64}\.html$/)])
  await page.getByRole('button', { name: 'Entrar como Ana', exact: true }).click()
  await page.getByRole('spinbutton', { name: 'Edad ficticia en años' }).fill('28')
  await page.getByRole('button', { name: 'Continuar', exact: true }).click()
  await expect(page.getByRole('radio', { name: 'Femenino', exact: true })).toBeVisible()
  await page.close()

  const reopened = await context.newPage()
  await context.setOffline(true)
  try {
    await reopened.goto('/instalar/')
    expect(await reopened.locator('html').getAttribute('data-publicacion')).toBeNull()
    await expect(reopened.getByRole('radio', { name: 'Femenino', exact: true })).toBeVisible()
    await reopened.getByRole('button', { name: 'Atrás', exact: true }).click()
    await expect(reopened.getByRole('spinbutton', { name: 'Edad ficticia en años' })).toHaveValue('28')
  } finally {
    await context.setOffline(false)
  }
  await reopened.goto('/simulador/')
  await expect(reopened.getByRole('button', { name: 'Abrir ejemplo con Ana', exact: true })).toBeVisible()
  expect(await reopened.evaluate(() => navigator.serviceWorker.controller)).toBeNull()
  const phone = reopened.frameLocator('iframe[title="HomeGym"]')
  await expect(phone.getByRole('radio', { name: 'Femenino', exact: true }).or(phone.getByRole('spinbutton'))).toBeVisible()
  expect(await phone.locator('body').evaluate(() => navigator.serviceWorker.controller)).toBeNull()
})
