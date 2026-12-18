import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, relative, resolve } from 'node:path'
import { expect, test as base, type Page } from '@playwright/test'

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

interface Site {
  origin: string
  disconnect(): void
  publish(): void
}

const test = base.extend<{ site: Site }>({
  site: async ({}, use) => {
    // Una copia por prueba evita compartir versiones, cachés o puertos entre navegadores.
    const root = resolve('dist')
    const files = new Map<string, Buffer>()
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const file = join(entry.parentPath, entry.name)
      files.set('/' + relative(root, file).replaceAll('\\', '/'), readFileSync(file))
    }
    const worker = files.get('/sw.js')?.toString()
    const html = files.get('/index.html')?.toString()
    if (!worker || !html)
      throw new Error('Falta la compilación de producción con el service worker en dist.')

    const server = createServer((request, response) => {
      const path = request.url?.split('?')[0]
      const file = path === '/' ? '/index.html' : (path ?? '')
      const data = files.get(file)
      if (!data) return response.writeHead(404).end()
      response.writeHead(200, {
        'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      })
      response.end(data)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string')
        throw new Error('No se pudo obtener el puerto de prueba.')
      await use({
        origin: `http://127.0.0.1:${address.port}`,
        disconnect() {
          files.clear()
        },
        publish() {
          // Mantener la lógica de producción y cambiar solo la clave de caché y una marca del HTML.
          const next = worker.replace(/homegym-[a-f0-9]+/, 'homegym-e2e-v2')
          expect(next).not.toBe(worker)
          files.set('/sw.js', Buffer.from(next))
          files.set('/index.html', Buffer.from(html.replace('<html ', '<html data-release="v2" ')))
        },
      })
    } finally {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    }
  },
})

async function install(page: Page, site: Site) {
  await page.goto(site.origin)
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker?.controller?.state), {
      message: 'El service worker inicial debe controlar la página',
      timeout: 15000,
    })
    .toBe('activated')
  await expect(page.getByRole('button', { name: 'Actualizar ahora' })).toHaveCount(0)
}

async function start(page: Page) {
  await page.getByRole('button', { name: 'Entrar como Ana' }).click()
  await page.getByRole('spinbutton', { name: 'Edad ficticia en años' }).fill('28')
}

test('abre la PWA sin conexión después de la primera carga y retoma el cuestionario', async ({
  site,
  context,
  page,
}) => {
  await install(page, site)
  const installAssets = await page.evaluate(async () => {
    const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!
    const touchIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')!
    const response = await fetch(manifest.href)
    if (!response.ok) throw new Error('No se pudo cargar el manifiesto de instalación.')
    const { start_url: start, display, icons } = await response.json() as {
      start_url: string
      display: string
      icons: { src: string; sizes: string; type: string }[]
    }
    async function decodeIcon(url: string) {
      const image = new Image()
      image.src = url
      await image.decode()
      return `${image.naturalWidth}x${image.naturalHeight}`
    }
    return {
      start: new URL(start, manifest.href).href,
      display,
      icons: await Promise.all(icons.map(async ({ src, sizes, type }) => ({
        sizes, type, decoded: await decodeIcon(new URL(src, manifest.href).href),
      }))),
      touchIcon: await decodeIcon(touchIcon.href),
    }
  })
  expect(installAssets.start).toBe(site.origin + '/')
  expect(installAssets.display).toBe('standalone')
  expect(installAssets.icons).toEqual(expect.arrayContaining([
    { sizes: '192x192', type: 'image/png', decoded: '192x192' },
    { sizes: '512x512', type: 'image/png', decoded: '512x512' },
  ]))
  expect(installAssets.touchIcon).toBe('192x192')
  await start(page)
  await page.getByRole('button', { name: 'Continuar' }).click()
  await expect(page.getByRole('radio', { name: 'Femenino' })).toBeVisible()
  await page.close()

  site.disconnect()
  await context.setOffline(true)
  const reopened = await context.newPage()
  const response = await reopened.goto(installAssets.start)
  expect(response?.ok()).toBe(true)
  await expect(reopened.getByRole('radio', { name: 'Femenino' })).toBeVisible()
  await reopened.getByRole('button', { name: 'Atrás' }).click()
  await expect(reopened.getByRole('spinbutton')).toHaveValue('28')
})

test('detecta una versión al recuperar el foco y espera la confirmación para activarla', async ({
  site,
  page,
}) => {
  await install(page, site)
  // Comenzar con la versión anterior ya instalada y controlando la navegación.
  await page.reload()
  await start(page)
  const update = page.getByRole('button', { name: 'Actualizar ahora' })
  await expect(update).toHaveCount(0)
  site.publish()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(update).toBeVisible({ timeout: 15000 })
  await expect
    .poll(() =>
      page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state),
    )
    .toBe('installed')
  await expect(page.locator('html')).not.toHaveAttribute('data-release', 'v2')
  await expect(page.getByRole('spinbutton')).toHaveValue('28')

  await page.getByRole('button', { name: 'Continuar' }).click()
  await expect(page.getByRole('radio', { name: 'Femenino' })).toBeVisible()
  site.disconnect()
  await update.click()
  await expect(page.locator('html')).toHaveAttribute('data-release', 'v2', { timeout: 15000 })
  await expect(page.getByRole('radio', { name: 'Femenino' })).toBeVisible()
  await expect(update).toHaveCount(0)
  expect(
    await page.evaluate(async () => (await caches.keys()).filter((key) => key.startsWith('homegym-'))),
  ).toEqual(['homegym-e2e-v2'])
})
