import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('cada medida conserva su serie y el historial completo al cambiar de período', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const journal = app.getByRole('region', { name: 'Peso y medidas', exact: true })
  const chart = journal.getByRole('img')
  const metric = journal.getByLabel('Medida de la gráfica')
  const period = journal.getByLabel('Período de la gráfica')

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Progreso').click()

  async function record(date: string, measures: Record<string, number>) {
    await button('Registrar peso y medidas').click()
    const form = app.getByRole('dialog', { name: 'Registrar peso y medidas', exact: true })
    await form.getByLabel('Fecha', { exact: true }).fill(date)
    for (const [label, value] of Object.entries(measures)) {
      await form.getByLabel(label, { exact: true }).fill(String(value))
    }
    await form.getByRole('button', { name: 'Guardar registro', exact: true }).click()
    await expect(form).toHaveCount(0)
  }

  const names = [
    ['waist', 'Cintura', 82], ['abdomen', 'Abdomen', 88], ['chest', 'Pecho', 96],
    ['arms', 'Brazos', 32], ['legs', 'Piernas', 54],
  ] as const
  await record('2025-12-04', { 'Peso (lb)': 168, 'Cintura (cm)': 85 })
  await record('2026-11-23', {
    'Peso (lb)': 164, ...Object.fromEntries(names.map(([, name, value]) => [name + ' (cm)', value + 2])),
  })
  await record('2026-12-03', Object.fromEntries(names.map(([, name, value]) => [name + ' (cm)', value + 1])))
  await record('2026-12-07', { 'Peso (lb)': 161 })
  await record('2026-12-14', Object.fromEntries(names.map(([, name, value]) => [name + ' (cm)', value])))

  await period.selectOption('week')
  await expect(journal.getByText('Sin registros de peso en este período.')).toBeVisible()
  await expect(chart).toHaveCount(0)
  await period.selectOption('month')
  await expect(chart).toHaveAccessibleName(/Peso · Este mes .*161 lb/)
  await expect(chart.locator('circle')).toHaveCount(1)
  await period.selectOption('year')
  await expect(chart.locator('circle')).toHaveCount(2)
  await expect(chart).toHaveAccessibleName(/164 lb.*161 lb/)
  await expect(chart).not.toHaveAccessibleName(/168 lb/)

  for (const [id, name, value] of names) {
    await metric.selectOption(id)
    await period.selectOption('week')
    await expect(chart).toHaveAccessibleName(new RegExp('^' + name + ' · Esta semana .*' + value + ' cm$'))
    await expect(chart.locator('circle')).toHaveCount(1)
    await period.selectOption('month')
    await expect(chart).toHaveAccessibleName(new RegExp('^' + name + ' · Este mes .*' + (value + 1) + ' cm.*' + value + ' cm$'))
    await expect(chart.locator('circle')).toHaveCount(2)
    await period.selectOption('year')
    await expect(chart).toHaveAccessibleName(new RegExp('^' + name + ' · Este año .*' + (value + 2) +
      ' cm.*' + (value + 1) + ' cm.*' + value + ' cm$'))
    await expect(chart.locator('circle')).toHaveCount(3)
  }

  await page.reload()
  await button('Progreso').click()
  await journal.getByText('Línea de tiempo', { exact: true }).click()
  const timeline = journal.getByRole('list', { name: 'Historial de progreso' })
  const items = timeline.getByRole('listitem').filter({ hasText: 'Peso y medidas' })
  await expect(items).toHaveCount(5)
  await expect(items.first()).toContainText('Piernas 54 cm')
  await expect(items.last()).toContainText('Peso 168 lb')
  await expect(items.last().locator('time')).toHaveAttribute('datetime', '2025-12-04')
})

test('Ana registra peso y cintura, cambia la unidad en Mi perfil, edita y elimina el registro', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const journal = app.getByRole('region', { name: 'Peso y medidas', exact: true })
  const history = journal.getByText('Historial de peso y medidas (1)', { exact: true })
  const empty = journal.getByText('Aún no tienes registros.', { exact: true })
  const dialog = (name: string) => app.getByRole('dialog', { name, exact: true })

  async function changeUnit(unit: 'kg' | 'lb') {
    await button('Mi perfil').click()
    const profile = dialog('Mi perfil')
    const select = profile.getByRole('combobox', { name: 'Unidad de peso' })
    await expect(select).toHaveValue(unit === 'kg' ? 'lb' : 'kg')
    await select.selectOption(unit)
    await profile.getByRole('button', { name: 'Cerrar', exact: true }).click()
  }

  async function reloadProgress() {
    await page.reload()
    await button('Progreso').click()
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Progreso').click()
  await expect(empty).toBeVisible()
  await button('Registrar peso y medidas').click()
  const create = dialog('Registrar peso y medidas')
  await expect(create.getByLabel('Fecha')).toHaveValue('2026-12-14')
  await create.getByLabel('Peso (lb)').fill('160')
  await create.getByLabel('Cintura (cm)').fill('82')
  await button('Guardar registro').click()
  const chart = journal.getByRole('img')
  await expect(chart).toHaveAccessibleName(/Peso .*160 lb/)
  await journal.getByLabel('Medida de la gráfica').selectOption('waist')
  await journal.getByLabel('Período de la gráfica').selectOption('week')
  await expect(chart).toHaveAccessibleName(/Cintura · Esta semana .*82 cm/)
  await journal.getByLabel('Medida de la gráfica').selectOption('weight')
  await journal.getByLabel('Período de la gráfica').selectOption('year')
  await history.click()
  await expect(journal.getByText('Peso 160 lb · Cintura 82 cm')).toBeVisible()

  await changeUnit('kg')
  await expect(chart).toHaveAccessibleName(/Peso .*72.57 kg/)
  const converted = journal.getByText('Peso 72.57 kg · Cintura 82 cm')
  await expect(converted).toBeVisible()
  await reloadProgress()
  await history.click()
  await expect(converted).toBeVisible()

  // Si se guardara el peso redondeado al corregir la cintura, al volver aparecerían 159.99 lb.
  await journal.getByRole('button', { name: 'Editar', exact: true }).click()
  const edit = dialog('Editar registro')
  await expect(edit.getByLabel('Peso (kg)')).toHaveValue('72.57')
  await edit.getByLabel('Cintura (cm)').fill('81.5')
  await button('Guardar registro').click()
  await expect(journal.getByText('Peso 72.57 kg · Cintura 81.5 cm')).toBeVisible()
  await changeUnit('lb')
  const corrected = journal.getByText('Peso 160 lb · Cintura 81.5 cm')
  await expect(corrected).toBeVisible()
  await reloadProgress()
  await history.click()
  await expect(corrected).toBeVisible()

  await journal.getByText('Línea de tiempo').click()
  const timeline = journal.getByRole('list', { name: 'Historial de progreso' })
  await expect(timeline).toContainText('Peso 160 lb · Cintura 81.5 cm')
  await journal.getByRole('button', { name: 'Eliminar', exact: true }).click()
  await dialog('Eliminar registro').getByRole('button', { name: 'Confirmar eliminación' }).click()
  await expect(timeline).toContainText('Plan actual')
  await expect(timeline).not.toContainText('Cintura')
  await expect(empty).toBeVisible()
  await reloadProgress()
  await expect(empty).toBeVisible()
  await expect(history).toHaveCount(0)
})
