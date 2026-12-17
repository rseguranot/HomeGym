import { expect, test, type Locator, type Page } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

const original = 'Huevos con tomate'
const replacement = 'Casabe con aguacate'

function button(scope: Page | Locator, name: string | RegExp) {
  return scope.getByRole('button', { name, exact: true })
}

async function acceptWeek(page: Page, profile: 'Ana' | 'Juan') {
  await button(page, 'Entrar como ' + profile).tap()
  const form = page.getByRole('form', { name: 'Cuestionario inicial' })
  const next = button(form, 'Continuar')
  const later = button(form, 'Responder después')
  async function choose(...names: string[]) {
    for (const name of names) {
      await form.getByLabel(name, { exact: true }).check()
      await next.tap()
    }
  }
  await expect(form.getByRole('heading')).toBeFocused()
  const age = form.getByRole('spinbutton', { name: 'Edad ficticia en años' })
  await age.fill('28')
  await expect(age).toHaveValue('28')
  await next.tap()
  await expect(form.getByRole('heading')).toHaveAccessibleDescription('Pregunta 2 de 21')
  await choose(profile === 'Ana' ? 'Femenino' : 'Masculino', 'Ganar fuerza')
  await later.tap() // Zonas
  await later.tap() // Capacidades
  await later.tap() // Próxima meta
  await choose('Principiante')
  await later.tap() // Peso
  await later.tap() // Estatura
  for (const name of ['Lunes', 'Miércoles', 'Viernes']) {
    await form.getByRole('checkbox', { name, exact: true }).check()
  }
  await next.tap()
  const time = form.getByLabel('Hora de entrenamiento')
  await time.fill('07:05')
  await time.blur()
  await expect(time).toHaveValue('07:05')
  await next.tap()
  await choose('20 min', 'Casa', 'Sin equipo')
  await later.tap() // Objetos de la casa
  await choose('Sin saltos', 'Vegetariana', 'Ninguna')
  await later.tap() // Alimentos que prefiere evitar
  await choose('Dame ánimo')
  await button(form, 'Ver mi plan').tap()
  await expect(page.getByTestId('day')).toHaveCount(7)
  await expect(page.getByTestId('day').first()).toContainText(original)
  await button(page, 'Aceptar mi plan').tap()
}

async function openFood(page: Page) {
  const tab = button(page.getByRole('navigation'), 'Alimentación')
  await expect(tab).toBeInViewport({ ratio: 1 })
  await tab.tap()
  await expect(tab).toHaveAttribute('aria-current', 'page')
}

async function logout(page: Page) {
  await button(page, 'Mi perfil').tap()
  await button(page.getByRole('dialog', { name: 'Mi perfil' }), 'Cerrar sesión').tap()
  await expect(button(page, 'Entrar como Ana')).toBeVisible()
}

async function checkWidth(page: Page, area = page.locator('html')) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await expect
    .poll(() => area.evaluate((node) => node.scrollWidth - node.clientWidth), {
      message: 'La pantalla móvil debe caber sin desplazamiento horizontal',
    })
    .toBeLessThanOrEqual(1)
}

function nextRecipe(page: Page, title: string) {
  return button(page, 'Próxima comida · Desayuno · ' + title)
}

async function expectBreakfast(page: Page, title: string) {
  const meals = page.getByRole('list', { name: 'Comidas del día' })
  await expect(nextRecipe(page, title)).toBeVisible()
  await expect(meals.getByRole('listitem')).toHaveCount(5)
  const pending = button(meals, 'Desayuno · ' + title + ' · Pendiente')
  await expect(pending).toHaveAttribute('aria-current', 'step')
}

async function confirmPortions(page: Page, portions = '1') {
  const field = page.getByRole('spinbutton', { name: 'Porciones por persona' })
  await expect(field).toHaveValue('1')
  if (portions !== '1') await field.fill(portions)
  await checkWidth(page)
  await button(page, 'Confirmar porciones').tap()
  // Las tarjetas ya se ven en la vista previa. El selector aparece al guardar las porciones.
  await expect(period(page)).toHaveValue('7')
  await expect(period(page).locator('option:checked')).toHaveText('7 días')
  await expectBreakfast(page, original)
}

function period(page: Page) {
  return page.getByRole('combobox', { name: 'Período del menú', exact: true })
}

async function changeBreakfast(page: Page) {
  await nextRecipe(page, original).tap()
  const recipe = page.getByRole('dialog', { name: original, exact: true })
  await expect(recipe).toContainText('Corta el huevo duro y el tomate en rodajas.')
  await checkWidth(page, recipe)
  await button(recipe, 'Cambiar plato').tap()
  const save = button(recipe, 'Guardar cambio')
  await expect(save).toBeDisabled()
  await recipe.getByRole('combobox', { name: 'Nuevo plato' }).selectOption({ label: replacement })
  await expect(recipe).toContainText('casabe · aguacate · tomate')
  await save.tap()
  await expect(recipe).toBeHidden()
  await expectBreakfast(page, replacement)
}

async function selectFortnight(page: Page) {
  const menu = period(page)
  await menu.selectOption({ label: '14 días' })
  await expect(menu).toHaveValue('14')
  await expect(menu).toBeEnabled()
  await expectBreakfast(page, replacement)
}

test.beforeEach(async ({ page }) => {
  // Lunes primero de febrero a las 06:30 en Santo Domingo, antes del desayuno.
  await page.clock.setFixedTime(new Date('2027-02-01T10:30:00Z'))
  await page.goto('/')
  await acceptWeek(page, 'Ana')
})

test('cambia la próxima receta y recupera el menú mensual sin conexión', async ({
  page,
  context,
}) => {
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'oscuro')
  await openFood(page)
  await confirmPortions(page)
  if (process.env.HG_CAPTURE) {
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: 'private/food-' + test.info().project.name + '.png' })
  }
  await changeBreakfast(page)
  await selectFortnight(page)

  // Comprobar que el período amplía el menú más allá de la semana de E1.
  await button(page, 'Siguiente').tap()
  await expect(button(page, /^lunes\D+0?8\b/i)).toHaveAttribute('aria-pressed', 'true')
  await expectBreakfast(page, 'Chía con mango')
  await button(page.getByRole('navigation'), 'Inicio').tap()
  await expect(button(page, /Desayuno.*Chía con mango/i)).toBeVisible()
  await openFood(page)
  await button(page, 'Anterior').tap()
  await expectBreakfast(page, replacement)

  await period(page).selectOption('2027-02')
  await expect(period(page).locator('option:checked')).toHaveText(/Mes completo · febrero.*2027/i)
  await expect(period(page)).toBeEnabled()
  await expectBreakfast(page, replacement)
  await checkWidth(page)
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state), {
      timeout: 15000,
    })
    .toBe('activated')

  await context.setOffline(true)
  await page.close()
  const reopened = await context.newPage()
  const response = await reopened.goto('/')
  expect(response?.ok()).toBe(true)
  expect(await reopened.evaluate(() => navigator.onLine)).toBe(false)
  await openFood(reopened)
  await expect(period(reopened)).toHaveValue('2027-02')
  await expectBreakfast(reopened, replacement)
  await nextRecipe(reopened, replacement).tap()
  const recipe = reopened.getByRole('dialog', { name: replacement, exact: true })
  await expect(recipe.getByRole('heading', { name: 'Ingredientes · 1 porción' })).toBeVisible()
  await expect(recipe).toContainText('Maja el aguacate y corta el tomate en rodajas.')
  await button(recipe, 'Cerrar').tap()
  await button(reopened, 'Siguiente').tap()
  await button(reopened, 'Siguiente').tap()
  await expect(button(reopened, /^lunes\D+15\b/i)).toHaveAttribute('aria-pressed', 'true')
  await expectBreakfast(reopened, 'Avena con manzana')
  await checkWidth(reopened)
})

test.describe('Alimentación en pantalla compacta', () => {
  test.use({ viewport: { width: 320, height: 568 } })

  test('mantiene separados los platos y las porciones de Ana y Juan', async ({ page }) => {
    await button(page, 'Mi perfil').tap()
    const profile = page.getByRole('dialog', { name: 'Mi perfil' })
    await button(profile, 'Claro').tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'claro')
    await button(profile, 'Cerrar').tap()
    await openFood(page)
    await confirmPortions(page, '2')
    await changeBreakfast(page)
    await selectFortnight(page)
    await checkWidth(page)
    await logout(page)

    await acceptWeek(page, 'Juan')
    await openFood(page)
    await confirmPortions(page)
    await expect(nextRecipe(page, replacement)).toHaveCount(0)
    await logout(page)

    await button(page, 'Entrar como Ana').tap()
    await openFood(page)
    await expect(period(page)).toHaveValue('14')
    await expectBreakfast(page, replacement)
    await checkWidth(page)
    await nextRecipe(page, replacement).tap()
    const recipe = page.getByRole('dialog', { name: replacement, exact: true })
    await expect(recipe.getByRole('heading', { name: 'Ingredientes · 2 porciones' })).toBeVisible()
    await checkWidth(page, recipe)
    await button(recipe, 'Cerrar').tap()
  })
})

test('consulta, confirma, corrige y elimina en el diario sin perder la despensa', async ({
  page,
}) => {
  await openFood(page)
  await button(page, 'Agregar comida').tap()
  await button(page, 'Confirmar porciones').tap()
  const dialog = page.getByRole('dialog')
  const diary = page.getByRole('region', { name: 'Diario de comidas' })
  const kcal = dialog.getByLabel(/Kcal estimadas/)
  const checked = dialog.getByLabel(/Revisé la porción/)
  await kcal.fill('250')
  await checked.check()
  await button(dialog, 'Consultar sin guardar').tap()
  await expect(diary).toHaveCount(0)
  await button(dialog, 'Revisar comida').tap()
  await button(dialog, 'Confirmar comida').tap()
  await expect(diary).toContainText('250 kcal')
  await expect(button(page, 'Próxima comida · Merienda de la mañana · Manzana')).toBeVisible()
  await expect(button(page, 'Merienda de la tarde · Mandarina · Pendiente')).toBeVisible()
  await button(diary, /Huevos con tomate/).tap()
  await kcal.fill('275')
  await checked.check()
  await button(dialog, 'Revisar comida').tap()
  await button(dialog, 'Confirmar cambios').tap()
  await expect(diary).toContainText('275 kcal')
  await button(page, 'Compras').tap()
  const tomato = dialog.locator('summary').filter({ hasText: /^tomate/i })
  await expect(tomato).toContainText('720 g')
  await tomato.tap()
  const pantry = dialog.getByRole('textbox', { name: 'Despensa de tomate (g)', exact: true })
  await pantry.fill('1')
  await button(dialog, 'Guardar y recalcular').tap()
  await expect(dialog).toContainText('Compras guardadas')
  await page.reload()
  await openFood(page)
  await expect(diary).toContainText('275 kcal')
  await button(diary, /Huevos con tomate/).tap()
  await button(dialog, 'Eliminar comida').tap()
  await button(dialog, 'Confirmar eliminación').tap()
  await expect(diary).toHaveCount(0)
  await expectBreakfast(page, original)
  await button(page, 'Compras').tap()
  await expect(tomato).toContainText('719 g')
  await tomato.tap()
  await expect(dialog).toContainText('Necesitas 720 g · Ya tienes 1 g')
  await expect(pantry).toHaveValue('1')
})
