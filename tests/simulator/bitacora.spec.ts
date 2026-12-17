import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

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

  await journal.getByRole('button', { name: 'Eliminar', exact: true }).click()
  await dialog('Eliminar registro').getByRole('button', { name: 'Confirmar eliminación' }).click()
  await expect(empty).toBeVisible()
  await reloadProgress()
  await expect(empty).toBeVisible()
  await expect(history).toHaveCount(0)
})
