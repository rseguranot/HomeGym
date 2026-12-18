import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('el simulador arranca aunque el documento del teléfono aún no tenga raíz', async ({ page }) => {
  const errors: Error[] = []
  page.on('pageerror', error => errors.push(error))
  await page.addInitScript(() => {
    if (window.top !== window) return
    const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentDocument')!
    let first = true
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentDocument', {
      ...descriptor,
      get(this: HTMLIFrameElement) {
        if (first && this.title === 'HomeGym') {
          first = false
          this.dataset.initialDocument = 'empty'
          return document.implementation.createDocument(null, '', null)
        }
        return descriptor.get!.call(this)
      },
    })
  })
  await page.goto('/simulador/')
  const phone = page.getByTitle('HomeGym', { exact: true })
  await expect(phone).toHaveAttribute('data-initial-document', 'empty')
  await page.getByRole('button', { name: 'Abrir ejemplo con Ana', exact: true }).click()
  await expect(phone.contentFrame().getByRole('button', { name: 'Aceptar mi plan', exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('Ana puede actualizar después de guardar el entrenamiento y recuperar la sesión en pausa', async ({ page }) => {
  await page.addInitScript(() => {
    for (const key of ['AudioContext', 'webkitAudioContext', 'speechSynthesis', 'SpeechSynthesisUtterance']) {
      Object.defineProperty(window, key, { value: undefined })
    }
  })
  await page.clock.install({ time: new Date('2026-12-14T08:00:00-04:00') })
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string | RegExp) => app.getByRole('button', { name, exact: true })
  const sample = page.getByRole('button', { name: 'Abrir ejemplo con Ana', exact: true })
  const reload = page.getByRole('button', { name: 'Recargar app', exact: true })
  const player = app.getByRole('dialog', { name: 'Entrenamiento guiado' })
  const update = button('Actualizar ahora')

  await sample.click()
  await button('Aceptar mi plan').click()
  await button('Entrenamiento').click()
  await expect(button(/^lunes\D+14\b/i)).toHaveAttribute('aria-pressed', 'true')
  await expect(update).toHaveCount(0)
  await button('Empezar entrenamiento').click()
  await expect(button('Pausar')).toBeVisible()
  await expect(reload).toBeDisabled()
  await expect(sample).toBeDisabled()

  // Solo cambia la consulta de versión. La recarga de / debe recibir el módulo real.
  const index = new URL('/index.html', page.url()).href
  const changed = 'src="/assets/index-cambiado.js"'
  await page.route(index, async route => {
    expect(route.request().method()).toBe('GET')
    expect(route.request().isNavigationRequest()).toBe(false)
    const response = await route.fetch()
    const html = await response.text()
    const body = html.replace(/(<script\b[^>]*type="module"[^>]*\s)src="\/assets\/index-[\w-]+\.js"/, '$1' + changed)
    expect(body).not.toBe(html)
    await route.fulfill({ response, body })
  }, { times: 1 })
  const [check] = await Promise.all([
    page.waitForResponse(index),
    app.locator('html').evaluate(() => window.dispatchEvent(new Event('focus'))),
  ])
  expect(await check.text()).toContain(changed)
  await expect(player).toBeVisible()
  // El diálogo oculta los controles de fondo del árbol de accesibilidad.
  await expect(app.getByText('Actualizar ahora', { exact: true })).toHaveCount(0)
  await button('Guardar y salir').click()
  await expect(button('Abrir sesión')).toBeVisible()
  await expect(reload).toBeEnabled()
  await expect(sample).toBeEnabled()
  await expect(update).toBeVisible()

  const [frame] = await Promise.all([
    page.waitForEvent('framenavigated', frame => frame === check.frame()),
    update.click(),
  ])
  expect(frame.url()).toBe(new URL('/', page.url()).href)
  await button('Entrenamiento').click()
  await expect(update).toHaveCount(0)
  await button('Abrir sesión').click()
  await expect(player.getByText(/en pausa/i)).toBeVisible()
  await expect(button('Reanudar')).toBeEnabled()
})
