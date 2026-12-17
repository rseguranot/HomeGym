import { expect, test, type Page } from '@playwright/test'

test.use({ viewport: { width: 1280, height: 1080 } })

function simulator(page: Page) {
  const phone = page.locator('iframe[title="HomeGym"]')
  const app = phone.contentFrame()
  const device = page.getByRole('combobox', { name: 'Dispositivo', exact: true })
  const rotate = page.getByRole('button', { name: 'Girar', exact: true })
  const reload = page.getByRole('button', { name: 'Recargar app', exact: true })
  const enter = app.getByRole('button', { name: 'Entrar como Ana', exact: true })
  const root = app.locator('html')

  async function expectSize(width: number, height: number) {
    // La escala visual del marco no debe modificar el área de la app.
    await expect
      .poll(() => root.evaluate(() => [window.innerWidth, window.innerHeight]))
      .toEqual([width, height])
  }

  return { phone, app, device, rotate, reload, enter, root, expectSize }
}

test.beforeEach(async ({ page }) => {
  await page.goto('/simulador/', { waitUntil: 'domcontentloaded' })
  await expect(simulator(page).enter).toBeVisible()
})

test('inicia en iPhone y conserva las dimensiones internas de cada modelo al girar', async ({
  page,
}) => {
  const { device, rotate, expectSize } = simulator(page)
  await expect(device).toHaveValue('iphone')
  await expectSize(390, 844)
  for (const [model, width, height] of [
    ['iphone', 390, 844],
    ['android', 412, 915],
    ['compact', 320, 568],
  ] as const) {
    await device.selectOption(model)
    await expectSize(width, height)
    await rotate.click()
    await expectSize(height, width)
    await rotate.click()
    await expectSize(width, height)
  }
})

test('permite girar con el teclado y entrar al cuestionario desde el marco', async ({ page }) => {
  const { device, rotate, enter, app, expectSize } = simulator(page)
  await device.focus()
  await page.keyboard.press('Tab')
  await expect(rotate).toBeFocused()
  await page.keyboard.press('Enter')
  await expectSize(844, 390)
  await expect(rotate).toBeFocused()
  await page.keyboard.press('Space')
  await expectSize(390, 844)
  await enter.press('Enter')
  await expect(app.getByRole('spinbutton', { name: 'Edad ficticia en años' })).toBeVisible()
})

test('al cambiar de tamaño conserva respuestas pendientes y al recargar recupera lo guardado', async ({
  page,
}) => {
  const { app, phone, enter, root, device, rotate, reload, expectSize } = simulator(page)
  const form = app.getByRole('form', { name: 'Cuestionario inicial' })
  const next = form.getByRole('button', { name: 'Continuar', exact: true })
  await enter.click()
  await form.getByRole('spinbutton', { name: 'Edad ficticia en años' }).fill('28')
  await next.click()
  for (const name of ['Femenino', 'Ganar fuerza', 'Principiante']) {
    await form.getByRole('radio', { name, exact: true }).check()
    await next.click()
    const skip = name === 'Ganar fuerza' ? 3 : name === 'Principiante' ? 2 : 0
    for (let i = 0; i < skip; i++) await form.getByRole('button', { name: 'Responder después' }).click()
  }
  const monday = form.getByRole('checkbox', { name: 'Lunes', exact: true })
  const friday = form.getByRole('checkbox', { name: 'Viernes', exact: true })
  await monday.check()
  await friday.check()

  const openedAt = await root.evaluate(() => performance.timeOrigin)
  async function expectPending() {
    expect(await root.evaluate(() => performance.timeOrigin)).toBe(openedAt)
    await expect(monday).toBeChecked()
    await expect(friday).toBeChecked()
  }
  await device.selectOption('compact')
  await expectSize(320, 568)
  await expectPending()
  await rotate.click()
  await expectSize(568, 320)
  await expectPending()
  await page.setViewportSize({ width: 480, height: 400 })
  await expect(phone).toBeInViewport({ ratio: 0.99 })
  await expectSize(568, 320)
  await expectPending()

  await next.press('Enter')
  const time = form.getByLabel('Hora de entrenamiento', { exact: true })
  await expect(time).toBeVisible()
  const shellOpenedAt = await page.evaluate(() => performance.timeOrigin)
  await Promise.all([
    page.waitForEvent('framenavigated', (frame) => frame.parentFrame() === page.mainFrame()),
    reload.click(),
  ])
  await expect(time).toBeVisible()
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(shellOpenedAt)
  await expectSize(568, 320)

  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(time).toBeVisible()
  await expect(device).toHaveValue('compact')
  await form.getByRole('button', { name: 'Atrás', exact: true }).press('Enter')
  await expect(monday).toBeChecked()
  await expect(friday).toBeChecked()
})

test('ajusta la pantalla y los controles a ventanas pequeñas sin desborde', async ({ page }) => {
  const { phone, device, rotate, reload, root, expectSize } = simulator(page)
  const zoom = page.getByRole('button', { name: 'Tamaño real', exact: true })
  await device.selectOption('android')
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 640, height: 360 },
  ]) {
    await page.setViewportSize(viewport)
    for (const [width, height] of [
      [412, 915],
      [915, 412],
    ]) {
      await expectSize(width, height)
      for (const control of [device, rotate, zoom, reload, phone]) {
        await expect(control).toBeInViewport({ ratio: 0.99 })
      }
      await expect
        .poll(() =>
          page.evaluate(() => {
            const doc = document.documentElement
            return Math.max(doc.scrollWidth - doc.clientWidth, doc.scrollHeight - doc.clientHeight)
          }),
        )
        .toBeLessThanOrEqual(1)
      // La app sí admite desplazamiento vertical dentro del teléfono.
      await expect
        .poll(() => root.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1)
      await rotate.click()
    }
  }
})

test('el ejemplo deja revisar el plan antes de aceptarlo y conserva un perfil activo', async ({
  page,
}) => {
  const { app } = simulator(page)
  const sample = page.getByRole('button', { name: 'Abrir ejemplo con Ana' })
  await sample.click()
  const accept = app.getByRole('button', { name: 'Aceptar mi plan' })
  await expect(accept).toBeVisible()
  await accept.click()
  await app.getByRole('button', { name: 'Alimentación', exact: true }).click()
  await expect(
    app.getByRole('list', { name: 'Comidas del día' }).getByRole('listitem'),
  ).toHaveCount(5)
  await sample.click()
  await expect(page.getByText(/Conservamos tu avance/)).toBeVisible()
  await expect(app.getByRole('list', { name: 'Comidas del día' })).toBeVisible()
})
