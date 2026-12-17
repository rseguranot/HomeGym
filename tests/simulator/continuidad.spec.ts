import { expect, test } from '@playwright/test'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Ana conserva su descanso y su reacción al recargar y al cambiar de perfil', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  const self = app.getByRole('region', { name: 'Tú', exact: true })
  const support = app.getByRole('region', { name: 'Luis', exact: true }).getByRole('status')

  async function checkAna() {
    await expect(button('Editar descanso')).toBeVisible()
    await button('Progreso').click()
    await expect(app.getByText('0 de 2 sesiones completadas', { exact: true })).toBeVisible()
    await button('Familia').click()
    await expect(self).toContainText('0 de 2 sesiones')
  }

  async function logout() {
    await button('Mi perfil').click()
    await button('Cerrar sesión').click()
    await expect(button('Entrar como Ana')).toBeVisible()
    await expect(support).toHaveCount(0)
  }

  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await button('Aceptar mi plan').click()
  await button('Programar descanso').click()
  await button('Guardar descanso').click()
  await checkAna()
  await button('Animar a Luis').click()
  await button('Aplausos').click()
  await expect(support).toContainText('👏')
  await page.reload()
  await checkAna()
  await expect(support).toContainText('👏')
  await logout()
  await page.reload()

  // Juan entrena ese mismo lunes y puede animar a Luis por su cuenta.
  await button('Entrar como Juan').click()
  const form = app.getByRole('form', { name: 'Cuestionario inicial' })
  const next = button('Continuar')
  const later = button('Responder después')
  await form.getByLabel('Edad ficticia en años').fill('28')
  await next.click()
  for (const name of ['Masculino', 'Ganar fuerza', 'Principiante', 'Lunes']) {
    await form.getByLabel(name, { exact: true }).check()
    await next.click()
    const skip = name === 'Ganar fuerza' ? 3 : name === 'Principiante' ? 2 : 0
    for (let i = 0; i < skip; i++) await later.click()
  }
  await form.getByLabel('Hora de entrenamiento').fill('08:30')
  await next.click()
  for (const name of ['20 min', 'Casa', 'Sin equipo', 'Sin saltos', 'Variada', 'Ninguna']) {
    await form.getByLabel(name, { exact: true }).check()
    await next.click()
    if (name === 'Sin equipo' || name === 'Ninguna') await later.click()
  }
  await form.getByLabel('Dame ánimo', { exact: true }).check()
  await next.click()
  await button('Ver mi plan').click()
  await button('Aceptar mi plan').click()
  await button('Familia').click()
  await expect(self).toContainText('0 de 1 sesión')
  await expect(support).toBeEmpty()
  await button('Animar a Luis').click()
  await button('Fuerza').click()
  await expect(support).toContainText('💪')
  await logout()

  await button('Entrar como Ana').click()
  await checkAna()
  await expect(support).toContainText('👏')
})
