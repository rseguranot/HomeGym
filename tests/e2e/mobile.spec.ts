import { expect, test, type Locator, type Page } from '@playwright/test'

const viewports = [{ width: 320, height: 568 }, { width: 390, height: 844 }]
const sections = ['Inicio', 'Entrenamiento', 'Alimentación', 'Progreso', 'Familia']
const dateName = /^(lunes|martes|miércoles|jueves|viernes|sábado|domingo)\D+\d/i
const mealName = /^(desayuno|merienda de la mañana|almuerzo|merienda de la tarde|cena)/i

function button(scope: Page | Locator, name: string | RegExp) {
  return scope.getByRole('button', { name, exact: true })
}

async function checkWidth(page: Page, container = page.locator('html')) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const overflow = await container.evaluate(node => node.scrollWidth - node.clientWidth)
  expect(overflow, 'El contenido debe caber sin desplazamiento horizontal').toBeLessThanOrEqual(0)
}

async function activateWeek(page: Page) {
  const form = page.getByRole('form', { name: 'Cuestionario inicial' })
  const next = button(form, 'Continuar')
  const later = button(form, 'Responder después')
  const progress = form.getByRole('progressbar', { name: 'Progreso del cuestionario' })
  async function skip(step: number) {
    await expect(progress).toHaveAttribute('value', String(step))
    await checkWidth(page)
    await later.tap()
  }
  async function choose(...names: string[]) {
    for (const name of names) {
      await form.getByLabel(name, { exact: true }).check()
      await next.tap()
    }
  }
  const age = form.getByRole('spinbutton')
  await age.fill('28')
  await expect(age).toHaveValue('28')
  await next.tap()
  await expect(form.getByRole('heading')).toHaveAccessibleDescription('Pregunta 2 de 21')
  await expect(progress).toHaveAttribute('max', '21')
  await choose('Femenino', 'Ganar fuerza')
  await skip(4)
  await skip(5)
  await skip(6)
  await choose('Principiante')
  await skip(8)
  await skip(9)
  for (const name of ['Lunes', 'Miércoles', 'Viernes']) {
    await form.getByRole('checkbox', { name }).check()
  }
  await next.tap()
  await expect(form.getByRole('heading', { name: '¿A qué hora quieres entrenar?' })).toBeFocused()
  const time = form.getByLabel('Hora de entrenamiento')
  await time.fill('07:05')
  await time.blur()
  await expect(time).toHaveValue('07:05')
  await next.tap()
  await choose('20 min', 'Casa', 'Sin equipo')
  await skip(15)
  await choose('Sin saltos', 'Vegetariana', 'Ninguna')
  await skip(19)
  const motivation = form.getByRole('radio', { name: 'Dame ánimo', exact: true })
  await motivation.check()
  await expect(button(form, 'Ver mi plan')).toHaveCount(0)
  await next.tap()
  await expect(progress).toHaveAttribute('value', '21')
  await expect(later).toBeVisible()
  const extra = form.getByRole('checkbox', { name: 'Que me retes', exact: true })
  await extra.check()
  await button(form, 'Atrás').tap()
  await expect(motivation).toBeChecked()
  await next.tap()
  await expect(extra).toBeChecked()
  await checkWidth(page)
  await button(form, 'Ver mi plan').tap()
  await expect(page.getByTestId('day')).toHaveCount(7)
  await checkWidth(page)

  // El cambio permite detectar si el calendario vuelve a generar la semana original.
  await button(page, 'Hacer ajustes').tap()
  const edit = page.getByRole('dialog', { name: 'Ajustar horario' })
  await edit.getByLabel('Nueva hora').fill('18:30')
  await button(edit, 'Guardar horario').tap()
  await expect(page.getByTestId('day').nth(0)).toContainText('18:30')
  await button(page, 'Aceptar mi plan').tap()
  await expect(page.getByRole('navigation')).toBeVisible()
  await checkWidth(page)
}

for (const viewport of viewports) {
  test.describe(`Móvil de ${viewport.width} px`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true, locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

    test.beforeEach(async ({ page }) => {
      // Miércoles de una semana que comienza en diciembre y termina en enero.
      await page.clock.setFixedTime(new Date('2026-12-30T12:00:00Z'))
      await page.goto('/')
      await button(page, 'Entrar como Ana').tap()
      const form = page.getByRole('form', { name: 'Cuestionario inicial' })
      await expect(form.getByRole('heading')).toBeFocused()
      expect(await page.evaluate(() => document.documentElement.clientWidth)).toBe(viewport.width)
    })

    test('el cuestionario anuncia el progreso y vincula el error con el campo enfocado', async ({ page }) => {
      const form = page.getByRole('form')
      const heading = form.getByRole('heading', { level: 1 })
      const age = form.getByRole('spinbutton', { name: 'Edad ficticia en años' })
      const progress = form.getByRole('progressbar', { name: 'Progreso del cuestionario' })
      const initialTotal = await progress.getAttribute('max')
      expect(['19', '21']).toContain(initialTotal)
      await expect(heading).toHaveAccessibleDescription('Pregunta 1 de ' + initialTotal)
      await expect(progress).toHaveAttribute('value', '1')
      await age.fill('14')
      await age.press('Enter')
      await expect(form.getByRole('alert')).toContainText('al menos 15 años')
      await expect(age).toHaveAttribute('aria-invalid', 'true')
      await expect(age).toHaveAccessibleDescription(/al menos 15 años/)
      await expect(age).toBeFocused()
      await checkWidth(page)
      await age.fill('15')
      await age.press('Enter')
      await expect(progress).toHaveAttribute('value', '2')
      await expect(progress).toHaveAttribute('max', '19')
      await expect(heading).toHaveAccessibleDescription('Pregunta 2 de 19')
      await expect(heading).toBeFocused()
      await expect(form.getByRole('alert')).toHaveCount(0)
    })

    test('al cerrar el perfil con teclado se recupera el foco del botón de apertura', async ({ page }) => {
      const trigger = button(page, 'Mi perfil')
      const profile = page.getByRole('dialog', { name: 'Mi perfil' })
      for (const key of ['Escape', 'Enter']) {
        await trigger.press('Enter')
        await expect(button(profile, 'Cerrar')).toBeFocused()
        await page.keyboard.press(key)
        await expect(profile).toBeHidden()
        await expect.soft(trigger, `Foco al cerrar con ${key}`).toBeFocused({ timeout: 1000 })
      }
    })

    test('los temas manuales prevalecen y el automático sigue al teléfono después de recargar', async ({ page }) => {
      const profile = page.getByRole('dialog', { name: 'Mi perfil' })
      const root = page.locator('html')
      async function selectTheme(name: string, scheme: 'light' | 'dark') {
        await button(profile, name).tap()
        await expect(profile.getByRole('button', { pressed: true })).toHaveAccessibleName(name)
        await expect(root).toHaveCSS('color-scheme', scheme)
        await checkWidth(page, profile)
      }
      await page.emulateMedia({ colorScheme: 'dark' })
      await button(page, 'Mi perfil').tap()
      await selectTheme('Claro', 'light')
      const light = await page.locator('body').evaluate(node => getComputedStyle(node).backgroundColor)
      await page.emulateMedia({ colorScheme: 'light' })
      await selectTheme('Oscuro', 'dark')
      const dark = await page.locator('body').evaluate(node => getComputedStyle(node).backgroundColor)
      expect(dark).not.toBe(light)
      await selectTheme('Automático', 'light')
      await expect(page.locator('body')).toHaveCSS('background-color', light)
      await page.reload()
      await button(page, 'Mi perfil').tap()
      await expect(button(profile, 'Automático')).toHaveAttribute('aria-pressed', 'true')
      await page.emulateMedia({ colorScheme: 'dark' })
      await expect(root).toHaveCSS('color-scheme', 'dark')
      await expect(page.locator('body')).toHaveCSS('background-color', dark)
      await page.emulateMedia({ colorScheme: 'light' })
      await expect(page.locator('body')).toHaveCSS('background-color', light)
    })

    test('navega entre semanas y meses sin perder el plan al cambiar de año', async ({ page }) => {
      await activateWeek(page)
      const dates = button(page, dateName)
      const selected = page.getByRole('button', { pressed: true, name: dateName })
      const empty = page.getByRole('heading', { name: 'Sin plan para esta fecha' })
      const month = page.getByRole('dialog', { name: 'Calendario' })
      await expect(dates).toHaveCount(7)
      await expect(selected).toHaveAccessibleName(/^miércoles\D+30.*dic/i)
      await button(page, /^jueves\D+31.*dic/i).tap()
      await expect(button(page, /Descanso.*Ver semana/i)).toBeVisible()
      await expect(button(page, mealName)).toHaveCount(5)
      await button(page, 'Siguiente').tap()
      await expect(selected).toHaveAccessibleName(/^jueves\D+0?7.*ene/i)
      await expect(empty).toBeVisible()
      await expect(button(page, mealName)).toHaveCount(0)
      await button(page, 'Anterior').tap()
      await expect(selected).toHaveAccessibleName(/^jueves\D+31.*dic/i)

      await button(page, /diciembre.*2026/i).tap()
      await expect(button(month, 'Cerrar')).toBeFocused()
      await expect(button(month, dateName)).toHaveCount(31)
      await checkWidth(page, month)
      await button(month, 'Siguiente').tap()
      await expect(button(month, /enero.*2027/i)).toBeVisible()
      await button(month, 'Siguiente').tap()
      await expect(button(month, /febrero.*2027/i)).toBeVisible()
      await expect(button(month, dateName)).toHaveCount(28)
      await button(month, 'Anterior').tap()
      await button(month, /^viernes\D+0?1\b.*ene/i).tap()
      await expect(month).toBeHidden()
      await expect(selected).toHaveAccessibleName(/^viernes\D+0?1\b.*ene/i)
      await expect(button(page, /07:05/)).toBeVisible()
      await expect(button(page, mealName)).toHaveCount(5)
      await button(page, /enero.*2027/i).tap()
      await button(month, /^lunes\D+0?4\b.*ene/i).tap()
      await expect(empty).toBeVisible()
      await button(page, 'Ver mi semana').tap()
      await expect(selected).toHaveAccessibleName(/^lunes\D+28.*dic/i)
      await expect(button(page, /18:30/)).toBeVisible()
      await expect(button(page, /Desayuno.*Huevos con tomate/i)).toBeVisible()
      await button(page, 'Anterior').tap()
      await expect(empty).toBeVisible()
      await button(page, /diciembre.*2026/i).tap()
      await button(month, 'Volver a mi plan').tap()
      await expect(month).toBeHidden()
      await expect(selected).toHaveAccessibleName(/^lunes\D+28.*dic/i)
      await expect(button(page, /18:30/)).toBeVisible()
      await checkWidth(page)
    })

    test('las cinco secciones señalan la página actual y permiten acceder al coach', async ({ page }) => {
      await activateWeek(page)
      const nav = page.getByRole('navigation')
      const coach = button(page, 'Hablar con Sofía')
      const chat = page.getByRole('dialog', { name: 'Sofía · Demo' })
      await expect(nav.getByRole('button')).toHaveText(sections)
      for (const section of sections) {
        const tab = button(nav, section)
        await expect(tab).toBeInViewport({ ratio: 1 })
        await tab.tap()
        await expect(tab).toHaveAttribute('aria-current', 'page')
        await expect(nav.locator('[aria-current="page"]')).toHaveCount(1)
        await checkWidth(page)
        await checkWidth(page, nav)
        await expect(coach).toBeInViewport({ ratio: 1 })
        await coach.tap()
        await expect(chat).toBeVisible()
        await checkWidth(page, chat)
        await button(chat, 'Cerrar').tap()
        await expect(chat).toBeHidden()
        await expect(tab).toHaveAttribute('aria-current', 'page')
      }
    })
  })
}
