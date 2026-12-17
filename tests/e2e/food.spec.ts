import { expect, test, type Page } from '@playwright/test'
import { build } from 'esbuild'

declare const foodLab: typeof import('../integration/food-lab')

let script: string

async function inject(page: Page) {
  // La demo proporciona el origen y su caché. El código de prueba solo existe en esta pestaña.
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state), {
    timeout: 15000,
  }).toBe('activated')
  expect(await page.evaluate(() => 'foodLab' in window)).toBe(false)
  await page.addScriptTag({ content: script })
}

test.beforeAll(async () => {
  const bundle = await build({
    entryPoints: ['tests/integration/food-lab.ts'],
    write: false,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'foodLab',
  })
  script = bundle.outputFiles[0].text
})

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await inject(page)
})

async function reloadOffline(page: Page) {
  const response = await page.reload()
  expect(response?.ok()).toBe(true)
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  await inject(page)
}

test('conserva la comida corregida y la despensa sin conexión y aísla perfiles y hogares', async ({
  page, context,
}) => {
  const original = await page.evaluate(() => foodLab.register())
  expect(original.revision).toBe(1)
  expect(original.entries).toHaveLength(1)
  expect(original.entries[0]).toMatchObject({
    profileId: 'perfil-a', date: '2026-12-28', title: 'Casabe con aguacate', source: 'menu',
    portions: 1.5, estimatedKcal: 270,
  })

  await context.setOffline(true)
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  const correction = await page.evaluate(() => foodLab.correct())
  const saved = await page.evaluate(() => foodLab.read())
  expect(saved.diary.revision).toBe(2)
  expect(saved.diary.entries).toHaveLength(1)
  expect(saved.diary.entries[0]).toMatchObject({
    id: original.entries[0].id, portions: 0.75, estimatedKcal: 135,
    ingredients: [
      { ingredient: 'casabe', unit: 'g', quantity: 30 },
      { ingredient: 'aguacate', unit: 'g', quantity: 45 },
      { ingredient: 'tomate', unit: 'g', quantity: 60 },
    ],
  })
  expect(saved.estimatedKcal).toBe(135)
  expect(saved.pending).toBe(4)

  await reloadOffline(page)
  const restored = await page.evaluate(() => foodLab.read())
  expect(restored).toEqual(saved)
  expect(restored.stock).toEqual({
    revision: 1,
    stock: {
      householdId: 'demo:perfil-a',
      pantry: [{ ingredient: 'casabe', unit: 'g', quantity: 35.5 }],
      purchased: [{ ingredient: 'casabe', unit: 'g', quantity: 14.5 }],
    },
  })
  // Se mantienen las 3,5 porciones de casabe planificadas aunque se corrija el consumo.
  expect(restored.corn).toMatchObject({
    ingredient: 'casabe', unit: 'g', quantity: 140, covered: 50, toBuy: 90,
  })
  expect(restored.otherDiary).toEqual({ profileId: 'perfil-b', revision: 0, entries: [] })
  expect(restored.otherProfile).toEqual({ stock: { householdId: 'demo:perfil-a' }, revision: 0 })
  expect(restored.otherHousehold).toEqual({ stock: { householdId: 'demo:perfil-b' }, revision: 0 })

  // Reenviar la revisión original tras perder la respuesta debe conservar el mismo registro.
  const retry = await page.evaluate(review => foodLab.retry(review), correction)
  expect(retry).toEqual(restored.diary)
  expect(await page.evaluate(() => foodLab.read())).toEqual(restored)
})

test('loadFood recupera 14 días, porciones y la exclusión semanal sin alterar las compras', async ({
  page, context,
}) => {
  const configured = await page.evaluate(() => foodLab.configureMenu())
  expect(configured).toMatchObject({ status: 'review', hadEgg: true, entries: 0 })
  await context.setOffline(true)
  await page.evaluate(() => foodLab.recordHalf())
  const saved = await page.evaluate(() => foodLab.readMenu())
  await reloadOffline(page)
  const restored = await page.evaluate(() => foodLab.readMenu())
  expect(restored).toEqual(saved)

  const { menu, base, breakfast, exclusions, purchases, entries, other } = restored
  expect(restored.period).toEqual({ start: '2026-12-28', days: 14 })
  expect(menu.profileIds).toEqual(['menu-principal'])
  expect(menu.days).toHaveLength(14)
  const dishes = menu.days.flatMap(day => day.dishes)
  expect(dishes).toHaveLength(70)
  const servings = dishes.flatMap(dish => dish.servings)
  expect(new Set(servings.map(item => item.mealId)).size).toBe(70)
  expect(base).toBe(1)
  expect(servings.filter(item => item.portions === base)).toHaveLength(69)
  expect(breakfast).toMatchObject({ id: configured.mealId, title: 'Casabe con aguacate', portions: 1.5 })
  expect(exclusions).toEqual([
    { kind: 'ingredient', name: 'huevo', from: '2026-12-28', duration: 'week' },
  ])
  const ingredients = menu.days.map(day => day.dishes.flatMap(dish => dish.ingredients))
  expect(ingredients.slice(0, 7).flat()).not.toContain('huevo')
  expect(ingredients.slice(7).flat()).toContain('huevo')
  const snacks = dishes.filter(dish => dish.slot.startsWith('Merienda'))
  expect(snacks).toHaveLength(28)
  for (const snack of snacks) {
    expect(snack.ingredients).toEqual([snack.title.toLowerCase()])
  }
  expect(other).toEqual({
    status: 'review', profileId: 'menu-pendiente', exclusions: [],
    period: { start: '2026-12-28', days: 7 },
  })

  expect(entries).toHaveLength(1)
  expect(entries[0]).toMatchObject({ id: breakfast.id, portions: 0.75, estimatedKcal: 135 })
  expect(purchases).toEqual(configured.purchases)
  const { freshWeeks, general } = purchases
  expect(freshWeeks.map(week => week.monday)).toEqual(['2026-12-28', '2027-01-04'])
  expect(freshWeeks.every(week => week.items.every(item => item.fresh))).toBe(true)
  // Los 40 g de despensa descuentan una sola vez, en la primera semana.
  const [first, second] = freshWeeks.map(week => week.items.find(item => item.ingredient === 'tomate'))
  expect(first).toMatchObject({ unit: 'g', quantity: 520, covered: 40, toBuy: 480 })
  expect(second).toMatchObject({ unit: 'g', quantity: 640, covered: 0, toBuy: 640 })
  expect(restored.next.monday).toBe('2027-01-04')
  expect(restored.next.purchases.freshWeeks).toEqual([freshWeeks[1]])
  expect(restored.next.days.flatMap(day => day.meals.map(item => item.title)))
    .toEqual(dishes.slice(35).map(item => item.title))
  const quantity = first!.quantity + second!.quantity
  expect(general.find(item => item.ingredient === 'tomate')).toMatchObject({
    quantity, covered: 40, toBuy: quantity - 40,
  })
})
