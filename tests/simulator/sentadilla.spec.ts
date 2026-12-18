import { expect, test, type Locator } from '@playwright/test'
import sharp from 'sharp'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo', reducedMotion: 'no-preference' })

const framePath = (phase: number) => `/media/sentadilla-secuencia-sofia-${phase}.webp`
const pose = (guide: Locator) => guide.getByRole('img', { name: /^Sofía muestra la media sentadilla\./ })

test('Ana puede elegir la silla estable que declaró para su sesión en casa', async ({ page }) => {
  const chair = 'Sentarse y levantarse de una silla'
  await page.clock.install({ time: new Date('2026-12-14T08:00:00-04:00') })
  await page.clock.pauseAt(new Date('2026-12-14T08:00:01-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const player = app.getByRole('dialog', { name: 'Entrenamiento guiado', exact: true })
  const library = app.getByRole('dialog', { name: 'Biblioteca de ejercicios', exact: true })
  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await app.getByRole('button', { name: 'Aceptar mi plan', exact: true }).click()
  await app.getByRole('button', { name: 'Entrenamiento', exact: true }).click()
  await app.getByRole('button', { name: 'Biblioteca de ejercicios', exact: true }).click()
  await library.getByRole('searchbox').fill('silla')
  await library.locator('summary').filter({ hasText: chair }).click()
  await expect(library).toContainText(/sin ruedas/)
  await library.getByRole('button', { name: 'Cerrar', exact: true }).click()

  await app.getByRole('button', { name: 'Empezar entrenamiento', exact: true }).click()
  await expect(player.getByRole('heading', { name: 'Movilidad de hombros', exact: true })).toBeVisible()
  await page.clock.fastForward(210_000)
  await expect(player.getByRole('heading', { name: 'Media sentadilla', exact: true })).toBeVisible()
  await player.getByRole('button', { name: 'Cambiar ejercicio', exact: true }).click()
  const confirmation = app.getByRole('dialog', { name: '¿Cambiar ejercicio?', exact: true })
  await expect(confirmation).toContainText(chair)
  await confirmation.getByRole('button', { name: 'Confirmar', exact: true }).click()
  await expect(player.getByRole('heading', { name: chair, exact: true })).toBeVisible()
})

test('la media sentadilla guía por fases sin contar la demostración y conserva la técnica sin imágenes', async ({
  page, baseURL,
}) => {
  // Los medios del diseño son privados. Este archivo WebP sintético solo sustituye el insumo de imagen.
  const frame = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#a8bd6f' } }).webp().toBuffer()
  const origin = new URL(baseURL!).origin
  let missing = true
  await page.route(url => url.origin === origin && [0, 1, 2].some(phase => url.pathname === framePath(phase)), async route => {
    const absent = missing && new URL(route.request().url()).pathname === framePath(1)
    await route.fulfill(absent
      ? { status: 404, headers: { 'cache-control': 'no-store' } }
      : { contentType: 'image/webp', body: frame, headers: { 'cache-control': 'no-store' } })
  })
  await page.addInitScript(() => {
    for (const key of ['AudioContext', 'webkitAudioContext', 'speechSynthesis', 'SpeechSynthesisUtterance']) {
      Object.defineProperty(window, key, { value: undefined })
    }
  })
  await page.clock.install({ time: new Date('2026-12-14T08:00:00-04:00') })
  await page.clock.pauseAt(new Date('2026-12-14T08:00:01-04:00'))
  await page.goto('/simulador/')

  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (scope: typeof app | Locator, name: string) => scope.getByRole('button', { name, exact: true })
  const library = app.getByRole('dialog', { name: 'Biblioteca de ejercicios', exact: true })
  const player = app.getByRole('dialog', { name: 'Entrenamiento guiado', exact: true })
  const count = player.getByRole('progressbar', { name: 'Repeticiones guiadas' })
  async function openLibrary() {
    await button(app, 'Biblioteca de ejercicios').click()
    await library.getByRole('searchbox', { name: 'Buscar por ejercicio o músculo' }).fill('Media sentadilla')
    await library.locator('summary').filter({ hasText: /^Media sentadilla$/ }).click()
  }
  async function expectPhase(guide: Locator, phase: number) {
    const image = pose(guide)
    await expect(image).toBeVisible()
    await expect(image).toHaveAttribute('src', framePath(phase))
    await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(2)
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button(app, 'Aceptar mi plan').click()
  await button(app, 'Entrenamiento').click()

  const unavailable = page.waitForResponse(response => response.url() === origin + framePath(1) && response.status() === 404)
  await openLibrary()
  await unavailable
  await expect(library).toContainText(/Mantén los talones apoyados/)
  await expect(button(library, 'Reproducir demostración')).toHaveCount(0)
  await expect(pose(library)).toHaveCount(0)
  await button(library, 'Cerrar').click()

  missing = false
  await openLibrary()
  await expectPhase(library, 0)
  await button(library, 'Reproducir demostración').click()
  await page.clock.fastForward(1_100)
  await expectPhase(library, 1)
  await page.clock.fastForward(1_000)
  await expectPhase(library, 2)
  await page.clock.fastForward(1_000)
  await expectPhase(library, 0)
  await button(library, 'Cerrar').click()
  await expect(player).toHaveCount(0)
  await button(app, 'Progreso').click()
  await expect(app.getByText('Aún no hay entrenamientos registrados.', { exact: true })).toBeVisible()

  await button(app, 'Entrenamiento').click()
  await app.locator('summary').filter({ hasText: /^Ajustar solo esta sesión$/ }).click()
  await button(app, 'Piernas').click()
  await button(app, 'Empezar entrenamiento').click()
  await expect(player.getByRole('heading', { name: 'Marcha en el sitio', exact: true })).toBeVisible()
  await page.clock.fastForward(30_000)
  await expect(player.getByRole('heading', { name: 'Media sentadilla', exact: true })).toBeVisible()
  await expectPhase(player, 0)
  await page.clock.fastForward(4_250)
  await expectPhase(player, 1)
  await expect(count).toHaveAttribute('aria-valuenow', '1')

  await button(player, 'Repetir demostración').click()
  await expect(player).toContainText('Demostración · Conteo en pausa')
  await expectPhase(player, 0)
  await page.clock.fastForward(1_100)
  await expectPhase(player, 1)
  await expect(count).toHaveAttribute('aria-valuenow', '1')
  await page.clock.fastForward(1_000)
  await expectPhase(player, 2)
  await expect(count).toHaveAttribute('aria-valuenow', '1')
  await page.clock.fastForward(1_000)
  await expectPhase(player, 0)
  await expect(count).toHaveAttribute('aria-valuenow', '1')
  await button(player, 'Reanudar').click()
  await expect(button(player, 'Pausar')).toBeVisible()
  await page.clock.fastForward(2_000)
  await expect(count).toHaveAttribute('aria-valuenow', '2')
})
