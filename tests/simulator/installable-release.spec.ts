import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'

type Release = 'a' | 'b'

async function buildRelease(root: string, release: Release) {
  const dir = join(root, release)
  await mkdir(join(dir, 'assets'), { recursive: true })
  await writeFile(join(dir, 'index.html'), `<!doctype html><html><head>
    <link rel="manifest" href="/manifest.webmanifest">
    <script type="module" src="/assets/index-${release}.js"></script>
    </head><body><main></main><script>
      navigator.serviceWorker.register('/instalar/sw.js');
    </script></body></html>`)
  await writeFile(join(dir, 'manifest.webmanifest'), JSON.stringify({ name: 'HomeGym de prueba', display: 'standalone' }))
  await writeFile(join(dir, 'assets', `index-${release}.js`),
    `document.querySelector('main').textContent = 'Compilación ${release.toUpperCase()}';`)
  execFileSync(process.execPath, ['scripts/service-worker.mjs', '--installable', dir])
}

test('una primera instalación durante el cambio de publicación conserva una compilación completa sin red', async ({ browser }) => {
  const root = await mkdtemp(join(tmpdir(), 'homegym-release-'))
  let publishedHtml: Release = 'a'
  let publishedWorker: Release = 'a'
  const server = createServer(async (request, response) => {
    const path = request.url
    try {
      let body: Buffer
      let contentType: string
      if (path === '/instalar/' || path === '/instalar/index.html') {
        body = await readFile(join(root, publishedHtml, 'instalar', 'index.html'))
        contentType = 'text/html'
      } else if (path === '/instalar/sw.js') {
        body = await readFile(join(root, publishedWorker, 'instalar', 'sw.js'))
        contentType = 'text/javascript'
      } else if (path === '/instalar/manifest.webmanifest') {
        body = await readFile(join(root, publishedHtml, 'instalar', 'manifest.webmanifest'))
        contentType = 'application/manifest+json'
      } else if (path && /^\/instalar\/app-[a-f0-9]{64}\.html$/.test(path)) {
        const snapshot = path.slice('/instalar/'.length)
        body = await readFile(join(root, 'a', 'instalar', snapshot))
          .catch(() => readFile(join(root, 'b', 'instalar', snapshot)))
        contentType = 'text/html'
      } else if (path === '/assets/index-a.js' || (path === '/assets/index-b.js' && publishedHtml === 'b')) {
        const release = path === '/assets/index-a.js' ? 'a' : 'b'
        body = await readFile(join(root, release, 'assets', `index-${release}.js`))
        contentType = 'text/javascript'
      } else {
        response.writeHead(404).end()
        return
      }
      response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' }).end(body)
    } catch {
      response.writeHead(404).end()
    }
  })

  try {
    await Promise.all([buildRelease(root, 'a'), buildRelease(root, 'b')])
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    for (const [online, worker] of [['a', 'a'], ['b', 'a'], ['b', 'b']] as const) {
      publishedHtml = online
      publishedWorker = worker
      const context = await browser.newContext()
      try {
        const page = await context.newPage()
        await page.goto(origin + '/instalar/')
        await expect(page.locator('main')).toHaveText(`Compilación ${online.toUpperCase()}`)
        await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
        await page.close()
        await context.setOffline(true)

        const reopened = await context.newPage()
        for (const path of ['/instalar/', '/instalar/index.html']) {
          const response = await reopened.goto(origin + path)
          expect(response?.fromServiceWorker()).toBe(true)
          expect(reopened.url()).toBe(origin + path)
          await expect(reopened.locator('main')).toHaveText(`Compilación ${worker.toUpperCase()}`)
        }
      } finally {
        await context.close()
      }
    }
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(root, { recursive: true, force: true })
  }
})
