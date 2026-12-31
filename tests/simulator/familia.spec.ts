import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Ana ve su progreso, su familia y las medallas de la semana antes y después de recargar', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const family = app.getByRole('navigation').getByRole('button', { name: 'Familia', exact: true })
  const member = (name: string) => app.getByRole('region', { name, exact: true })

  async function checkFamily() {
    await family.click()
    await expect(family).toHaveAttribute('aria-current', 'page')
    await expect(app.getByRole('heading', { name: 'Mi familia', exact: true })).toBeVisible()
    await expect(member('Tú')).toBeVisible()
    await expect(member('Tú')).toContainText('0 de 3 sesiones')
    await expect(member('Luis')).toBeVisible()
    await expect(member('Luis')).toContainText('Bajó 1 lb')
    await expect(member('Luis')).toContainText('161 lb')
    await expect(member('Tú')).not.toContainText('Peso actual')
    await expect(member('Carla')).toBeVisible()
    await expect(app.getByRole('heading', { name: 'Medallas de la semana', exact: true })).toBeVisible()
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana', exact: true }).click()
  await app.getByRole('button', { name: 'Aceptar mi plan', exact: true }).click()
  await checkFamily()
  await page.reload()
  await checkFamily()
})
