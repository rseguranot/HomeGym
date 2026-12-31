import { devices, expect, test, type Page } from '@playwright/test'
import { selectTime } from '../time-field'

const publicInstallable = process.env.HG_INSTALLABLE_PUBLIC === '1'
test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

async function waitForInstallableWorker(page: Page) {
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? ''), {
    timeout: 25_000,
  }).toMatch(/\/instalar\/sw\.js$/)
}

test('la entrada instalable recupera el borrador sin red y deja el marco fuera de su caché', async ({ page, context }) => {
  if (!publicInstallable) {
    // Simula que el HTML público ya cambió y el worker todavía es de la publicación anterior.
    await context.route('**/instalar/', async route => {
      const response = await route.fetch()
      const html = await response.text()
      await route.fulfill({ response, body: html.replace('<html ', '<html data-publicacion="posterior" ') })
    }, { times: 1 })
  }
  const response = await page.goto('/instalar/')
  expect(response?.ok()).toBe(true)
  if (!publicInstallable) await expect(page.locator('html')).toHaveAttribute('data-publicacion', 'posterior')
  const manifest = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(manifest).toBe('/instalar/manifest.webmanifest')
  expect(await (await context.request.get(manifest!)).json()).toMatchObject({
    id: '/instalar/', start_url: '/instalar/', scope: '/instalar/', display: 'standalone',
  })
  await waitForInstallableWorker(page)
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
    expect((await reopened.goto('/instalar/'))?.fromServiceWorker()).toBe(true)
    expect(await reopened.locator('html').getAttribute('data-publicacion')).toBeNull()
    await expect(reopened.getByRole('radio', { name: 'Femenino', exact: true })).toBeVisible()
    await reopened.getByRole('button', { name: 'Atrás', exact: true }).click()
    await expect(reopened.getByRole('spinbutton', { name: 'Edad ficticia en años' })).toHaveValue('28')
  } finally {
    await context.setOffline(false)
  }
  await reopened.goto('/simulador/')
  await expect(reopened.getByRole('button', { name: 'Recargar app', exact: true })).toBeVisible()
  expect(await reopened.evaluate(() => navigator.serviceWorker.controller)).toBeNull()
  const phone = reopened.frameLocator('iframe[title="HomeGym"]')
  await expect(phone.getByRole('radio', { name: 'Femenino', exact: true }).or(phone.getByRole('spinbutton'))).toBeVisible()
  expect(await phone.locator('body').evaluate(() => navigator.serviceWorker.controller)).toBeNull()
})

test('el cuestionario conserva el borrado de una medida opcional al volver sin red', async ({ page, context }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const weight = page.getByRole('spinbutton', { name: /^Peso \(/ })
  const height = page.getByRole('spinbutton', { name: 'Estatura (cm)', exact: true })
  await page.goto('/instalar/')
  await waitForInstallableWorker(page)
  await button('Entrar como Ana').click()
  await page.getByRole('spinbutton', { name: 'Edad ficticia en años' }).fill('28')
  await button('Continuar').click()
  for (const name of ['Femenino', 'Ganar fuerza']) {
    await page.getByRole('radio', { name, exact: true }).check()
    await button('Continuar').click()
  }
  for (const name of ['¿Qué zonas quieres trabajar?', '¿Qué capacidades quieres mejorar?', '¿Cuál será tu próxima meta?']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
    await button('Responder después').click()
  }
  await page.getByRole('radio', { name: 'Principiante', exact: true }).check()
  await button('Continuar').click()
  await button('Kilogramos (kg)').click()
  await weight.fill('73')
  await button('Continuar').click()
  await height.fill('172')
  await button('Atrás').click()
  await expect(weight).toHaveValue('73')

  await context.setOffline(true)
  try {
    await weight.fill('')
    await button('Salir').click()
    await expect(button('Entrar como Ana')).toBeVisible()
    await page.reload()
    await button('Entrar como Ana').click()
    await expect(weight).toHaveValue('')
    await button('Continuar').click()
    await expect(height).toHaveValue('172')
  } finally {
    await context.setOffline(false)
  }
})

test('la entrada instalable recupera una serie sin red y conserva la corrección anterior al reiniciarla', async ({ context, page }) => {
  test.setTimeout(90_000)
  const monday = new Date('2026-12-14T08:00:00-04:00')
  const viewport = publicInstallable ? page.viewportSize() ?? devices['iPhone 14'].viewport : devices['iPhone 14'].viewport
  await page.setViewportSize(viewport)
  await context.addInitScript(() => {
    for (const key of ['AudioContext', 'webkitAudioContext', 'speechSynthesis', 'SpeechSynthesisUtterance']) {
      Object.defineProperty(window, key, { value: undefined })
    }
  })
  await page.clock.install({ time: monday })
  await page.clock.pauseAt(new Date(monday.getTime() + 1000))
  await page.goto('/instalar/')
  await waitForInstallableWorker(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const form = page.getByRole('form', { name: 'Cuestionario inicial' })
  const label = (name: string) => form.getByLabel(name, { exact: true })
  const next = button('Continuar')
  const later = button('Responder después')
  await button('Entrar como Ana').click()
  await label('Edad ficticia en años').fill('28')
  await next.click()
  for (const name of ['Femenino', 'Ganar fuerza', 'Principiante', 'Lunes']) {
    await label(name).check()
    await next.click()
    const skip = name === 'Ganar fuerza' ? 3 : name === 'Principiante' ? 2 : 0
    for (let i = 0; i < skip; i++) await later.click()
  }
  await selectTime(form, 'Hora de entrenamiento', '7', '30', 'AM')
  await next.click()
  for (const name of ['20 min', 'Casa', 'Sin equipo', 'Sin saltos', 'Variada', 'Ninguna']) {
    await label(name).check()
    await next.click()
    if (name === 'Sin equipo' || name === 'Ninguna') await later.click()
  }
  await label('Dame ánimo').check()
  await next.click()
  await button('Ver mi plan').click()
  await button('Aceptar mi plan').click()
  await expect(button('Entrenamiento')).toBeVisible()
  await context.setOffline(true)
  try {
    await page.getByRole('button', { name: 'Entrenamiento', exact: true }).click()
    await expect(page.getByRole('button', { name: /^lunes\D+14\b/i, exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.locator('summary').filter({ hasText: /^Ajustar solo esta sesión$/ }).click()
    await page.getByRole('button', { name: 'Piernas', exact: true }).click()
    await page.getByRole('button', { name: 'Empezar entrenamiento', exact: true }).click()
    const player = page.getByRole('dialog', { name: 'Entrenamiento guiado' })
    await expect(player.getByRole('heading', { name: 'Marcha en el sitio' })).toBeVisible()
    await page.clock.fastForward(60_000)
    await expect(player.getByText(/Meta 10 · Guiadas 10/)).toBeVisible()
    await player.getByLabel('Repeticiones realizadas', { exact: true }).fill('8')
    await player.getByRole('button', { name: 'Corregir', exact: true }).click()
    await expect(player.getByText(/Registradas 8/)).toBeVisible()
    await page.clock.fastForward(39_000)
    await expect(player.getByText(/Serie 2 de/)).toBeVisible()
    await expect(player.getByRole('progressbar', { name: 'Repeticiones guiadas' })).toHaveAttribute('aria-valuenow', '3')
    await player.getByRole('button', { name: 'Pausar', exact: true }).click()
    await expect(player.getByRole('button', { name: 'Reanudar', exact: true })).toBeEnabled()
    await player.getByRole('button', { name: 'Guardar y salir', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Abrir sesión', exact: true })).toBeEnabled()
    await page.close()

    const reopened = await context.newPage()
    await reopened.setViewportSize(viewport)
    const later = new Date(monday.getTime() + 600_000)
    await reopened.clock.install({ time: later })
    await reopened.clock.pauseAt(new Date(later.getTime() + 1000))
    expect((await reopened.goto('/instalar/'))?.fromServiceWorker()).toBe(true)
    await reopened.getByRole('button', { name: 'Entrenamiento', exact: true }).click()
    await reopened.getByRole('button', { name: 'Abrir sesión', exact: true }).click()
    const restored = reopened.getByRole('dialog', { name: 'Entrenamiento guiado' })
    await expect(restored.getByText('En pausa', { exact: true })).toBeVisible()
    await expect(restored.getByText(/Serie 2 de/)).toBeVisible()
    const repetitions = restored.getByRole('progressbar', { name: 'Repeticiones guiadas' })
    await expect(repetitions).toHaveAttribute('aria-valuenow', '3')
    await expect(restored.getByRole('button', { name: 'Reiniciar serie', exact: true })).toBeEnabled()
    await reopened.clock.fastForward(60_000)
    await expect(repetitions).toHaveAttribute('aria-valuenow', '3')
    await restored.getByRole('button', { name: 'Reanudar', exact: true }).click()
    await expect(restored.getByRole('button', { name: 'Pausar', exact: true })).toBeEnabled()
    await reopened.clock.fastForward(3250)
    await expect(repetitions).toHaveAttribute('aria-valuenow', '4')
    await restored.getByRole('button', { name: 'Pausar', exact: true }).click()
    await restored.getByRole('button', { name: 'Reiniciar serie', exact: true }).click()
    await expect(repetitions).toHaveAttribute('aria-valuenow', '0')
    await reopened.clock.fastForward(3250)
    await expect(repetitions).toHaveAttribute('aria-valuenow', '1')
    await restored.getByRole('button', { name: 'Terminar entrenamiento', exact: true }).click()
    const confirmation = reopened.getByRole('dialog', { name: '¿Terminar el entrenamiento?' })
    await confirmation.getByRole('button', { name: 'Confirmar', exact: true }).click()
    await restored.getByLabel('¿Cómo te sentiste?').fill('Pude retomar el ritmo.')
    await restored.getByRole('radio', { name: 'Adecuada', exact: true }).check()
    await restored.getByRole('button', { name: 'Guardar valoración', exact: true }).click()
    await expect(restored.getByRole('heading', { name: 'Resumen del entrenamiento' })).toBeVisible()
    const results = restored.locator('.session-results .row')
    await expect(results.filter({ hasText: 'Repeticiones guiadas' }).locator('b')).toHaveText('11')
    await expect(results.filter({ hasText: 'Repeticiones registradas' }).locator('b')).toHaveText('9')
  } finally {
    await context.setOffline(false)
  }
})
