import { expect, test } from '@playwright/test'
import { selectTime } from '../time-field'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('un cambio de perfil retira la semana anterior aunque termine tarde su lectura', async ({ page, context }) => {
  test.setTimeout(90_000)
  const monday = new Date('2026-12-14T08:00:00-04:00')
  await page.clock.setFixedTime(monday)
  await page.goto('/simulador/', { waitUntil: 'domcontentloaded' })
  const app = page.frameLocator('iframe[title="HomeGym"]')
  const button = (name: string) => app.getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: 'Abrir ejemplo con Ana', exact: true }).click()
  await button('Aceptar mi plan').click()
  await button('Entrenamiento').click()
  await button('Empezar entrenamiento').click()
  await button('Pausar').click()
  await button('Guardar y salir').click()
  await expect(button('Abrir sesión')).toBeVisible()

  const other = await context.newPage()
  await other.clock.setFixedTime(monday)
  await other.addInitScript(() => {
    // Retiene únicamente la entrega de la primera lectura ya consumada del plan.
    // Así la otra ventana puede cambiar el perfil en la base compartida.
    const add = IDBTransaction.prototype.addEventListener
    IDBTransaction.prototype.addEventListener = function (
      this: IDBTransaction, name: string, listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      if (name === 'complete' && typeof listener === 'function' && this.db.name === 'homegym-demo' && this.mode === 'readonly') {
        IDBTransaction.prototype.addEventListener = add
        return add.call(this, name, event => {
          Reflect.set(window, 'deliverSavedProfile', () => listener.call(this, event))
          document.documentElement.dataset.profileRead = 'pending'
        }, options)
      }
      return add.call(this, name, listener, options)
    }
  })
  await other.goto('/', { waitUntil: 'domcontentloaded' })
  await expect(other.locator('html')).toHaveAttribute('data-profile-read', 'pending')
  await button('Mi perfil').click()
  await button('Cerrar sesión').click()
  await button('Entrar como Juan').click()
  await expect(app.getByLabel('Edad ficticia en años')).toBeVisible()
  await expect(other.getByRole('alert')).toContainText('La sesión cambió en otra pestaña. Elige de nuevo tu perfil.')
  await other.bringToFront()
  await other.evaluate(async () => {
    Reflect.get(window, 'deliverSavedProfile')()
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
  await expect(other.getByRole('heading', { name: 'Elige un perfil', exact: true })).toBeVisible()
  await expect(other.getByRole('button', { name: 'Entrenamiento', exact: true })).toHaveCount(0)
  await other.getByRole('button', { name: 'Entrar como Ana', exact: true }).click()
  await other.getByRole('button', { name: 'Entrenamiento', exact: true }).click()
  await other.getByRole('button', { name: 'Abrir sesión', exact: true }).click()
  await expect(other.getByRole('button', { name: 'Reanudar', exact: true })).toBeVisible()
  await expect(app.getByRole('heading', { name: 'Elige un perfil', exact: true })).toBeVisible()
})

test('Ana conserva su descanso y su reacción al recargar y al cambiar de perfil', async ({ page }) => {
  test.setTimeout(90_000)
  await page.clock.setFixedTime(new Date('2026-12-14T08:00:00-04:00'))
  await page.goto('/simulador/', { waitUntil: 'domcontentloaded' })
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
  await selectTime(form, 'Hora de entrenamiento', '8', '30', 'AM')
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
