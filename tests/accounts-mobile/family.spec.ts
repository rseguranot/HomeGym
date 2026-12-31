import { test, expect, type Page } from '@playwright/test'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'
import { membershipKey } from '../../src/integration/account-scope'
import { delayReads } from './delayed-reads'
const press = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).click()
async function login(p: Page, sub: string) {
  await p.getByLabel('Cuenta simulada').selectOption('lab-' + sub)
  await press(p, 'Entrar al laboratorio')
}
test('solo el invitado entra, comparte hogar y recupera sus propias respuestas desde otro equipo', async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto('/')
  await login(page, 'alex')
  await page.getByLabel('Nombre de la familia').fill('Robles')
  await page.getByLabel('Nombre del primer hogar').fill('Norte')
  await press(page, 'Crear familia')
  await expect(page.getByRole('spinbutton')).toBeVisible()
  await press(page, 'Mi perfil')
  await press(page, 'Invitar familiar')
  await page.getByLabel('Correo de Google').fill('ana@example.test')
  const invitation = page.waitForResponse(
    (r) => r.url().endsWith('/account') && r.request().method() === 'POST',
  )
  await press(page, 'Crear invitación')
  const { invitationToken } = await (await invitation).json()
  await expect(page.getByRole('button', { name: 'Copiar enlace' })).toBeVisible()
  const invited = await browser.newPage()
  await invited.goto(baseURL + '/#invite=' + invitationToken)
  await login(invited, 'juan')
  expect(invited.url()).not.toContain('invite=')
  await invited.getByLabel('Edad en años cumplidos').fill('24')
  await press(invited, 'Aceptar invitación')
  await expect(invited.getByRole('alert')).toContainText('No se pudo aceptar')
  await press(invited, 'Cambiar de cuenta')
  await login(invited, 'ana')
  await invited.getByLabel('Edad en años cumplidos').fill('16')
  await press(invited, 'Aceptar invitación')
  await invited.getByRole('radio', { name: 'Femenino' }).check()
  await press(invited, 'Continuar')
  await expect(invited.getByText(/Soy Sofía/)).toBeVisible()
  await expect(invited.getByRole('radio', { name: 'Bajar de peso' })).toHaveCount(0)
  await invited.close()
  const other = await browser.newPage()
  await other.goto(baseURL + '/')
  await login(other, 'ana')
  await expect(other.getByText(/Soy Sofía/)).toBeVisible()
  await press(other, 'Mi perfil')
  const details = other.getByRole('dialog')
  await expect(details.getByText('Robles', { exact: true })).toBeVisible()
  await expect(details.getByText('2 de 5 cupos ocupados')).toBeVisible()
  await expect(details.getByText('Invitar familiar')).toHaveCount(0)
  await expect(details.getByText('alex@example.test')).toHaveCount(0)
  await other.close()
  await page.reload()
  await expect(page.getByRole('spinbutton')).toHaveValue('')
  await press(page, 'Mi perfil')
  await expect(page.getByText(/Transferir administración a Ana/)).toHaveCount(0)
  async function invite(from: Page, role: string, email: string) {
    await press(from, 'Invitar ' + role)
    await from.getByLabel('Correo de Google').fill(email + '@example.test')
    const result = from.waitForResponse(
      (r) => r.url().endsWith('/account') && r.request().method() === 'POST',
    )
    await press(from, 'Crear invitación')
    const context = await browser.newContext()
    const recipient = await context.newPage()
    await recipient.goto(baseURL + '/#invite=' + (await (await result).json()).invitationToken)
    await login(recipient, email)
    await recipient.getByLabel('Edad en años cumplidos').fill('25')
    await press(recipient, 'Aceptar invitación')
    return recipient
  }
  const admin = await invite(page, 'administrador', 'diego')
  await admin.getByLabel('Nombre de la familia').fill('Pinos')
  await admin.getByLabel('Nombre del primer hogar').fill('Sur')
  await press(admin, 'Crear familia')
  await expect(admin.getByRole('form', { name: 'Cuestionario inicial' })).toBeVisible()
  await press(admin, 'Mi perfil')
  const adult = await invite(admin, 'familiar', 'sol')
  await expect(adult.getByRole('radio', { name: 'Femenino' })).toBeVisible()
  await admin.reload()
  await press(admin, 'Mi perfil')
  await expect(admin.getByRole('button', { name: 'Salir de la familia' })).toBeDisabled()
  await press(admin, 'Transferir administración a Sol')
  await expect(admin.getByRole('button', { name: 'Confirmar transferencia' })).toBeDisabled()
  await admin.getByLabel(/Quiero transferir/).check()
  await press(admin, 'Confirmar transferencia')
  await expect(admin.getByRole('dialog', { name: 'Mi perfil' })).toHaveCount(0)
  await press(admin, 'Mi perfil')
  await expect(admin.getByRole('button', { name: 'Salir de la familia' })).toBeEnabled()
  await expect(admin.getByRole('button', { name: 'Invitar familiar' })).toHaveCount(0)
  await adult.reload()
  await press(adult, 'Mi perfil')
  await expect(adult.getByRole('button', { name: 'Invitar familiar' })).toBeVisible()
  const anotherTab = await admin.context().newPage()
  await anotherTab.goto(baseURL + '/')
  await login(anotherTab, 'diego')
  await expect(anotherTab.getByRole('button', { name: 'Mi perfil' })).toBeVisible()
  await press(admin, 'Salir de la familia')
  await press(admin, 'Confirmar salida')
  await anotherTab.bringToFront()
  await expect(anotherTab.getByRole('heading', { name: 'Tu historial se conserva' })).toBeVisible()
  await expect(anotherTab.getByRole('button', { name: 'Mi perfil' })).toHaveCount(0)
  await expect(anotherTab.getByLabel('Cuenta simulada')).toHaveCount(0)
  await anotherTab.reload()
  await expect(anotherTab.getByRole('heading', { name: 'Tu historial se conserva' })).toBeVisible()
  await anotherTab.close()
  await adult.context().close()
  await admin.context().close()
})

test('La transferencia de administración actualiza las ventanas de los dos titulares', async ({
  page, context, request, browserName,
}) => {
  test.slow()
  // Estos perfiles están libres en los servidores de recuperación.
  const origin = 'http://127.0.0.1:' + (browserName === 'webkit' ? 4202 : 4201)
  async function account(sub: string) {
    const session = await request.post(origin + '/session', { headers: { origin }, data: { sub: 'lab-' + sub } })
    await expect(session).toBeOK()
    const headers = { origin, authorization: 'Bearer ' + (await session.json()).key }
    return async (data: AccountCommand): Promise<AccountResult> => {
      const response = await request.post(origin + '/account', { headers, data })
      await expect(response).toBeOK()
      return response.json()
    }
  }
  const owner = await account('alex')
  const diego = await account('diego')
  const ana = await account('ana')
  const adminInvite = await owner({ type: 'invite', role: 'admin', email: 'diego@example.test' })
  await diego({ type: 'acceptInvite', token: adminInvite.invitationToken!, age: 25 })
  const family = await diego({ type: 'createFamily', name: 'Robles de prueba', household: 'Casa Este' })
  const memberInvite = await diego({ type: 'invite', role: 'member', email: 'ana@example.test' })
  const member = await ana({ type: 'acceptInvite', token: memberInvite.invitationToken!, age: 30 })
  const oldAdmin = await context.newPage()
  const newAdmin = await context.newPage()
  for (const [tab, profileId] of [
    [oldAdmin, family.view.snapshot!.profile.id],
    [newAdmin, member.view.snapshot!.profile.id],
  ] as const) {
    await tab.addInitScript((key) => {
      // Ventanas visibles sin depender de un cambio de foco del controlador.
      Object.defineProperty(document, 'hidden', { get: () => false })
      window.addEventListener('storage', event => {
        if (event.key === key) document.documentElement.dataset.membershipChanged = 'yes'
      })
    }, membershipKey(profileId))
  }
  for (const [tab, sub] of [[page, 'diego'], [oldAdmin, 'diego'], [newAdmin, 'ana']] as const) {
    await tab.goto(origin)
    await login(tab, sub)
    await press(tab, 'Mi perfil')
    await expect(tab.getByRole('heading', { name: 'Robles de prueba', exact: true })).toBeVisible()
  }
  const invite = (tab: Page) => tab.getByRole('button', { name: 'Invitar familiar', exact: true })
  await expect(invite(oldAdmin)).toBeVisible()
  await expect(invite(newAdmin)).toHaveCount(0)
  await press(page, 'Transferir administración a Ana')
  await page.getByLabel(/Quiero transferir/).check()
  await press(page, 'Confirmar transferencia')

  for (const tab of [oldAdmin, newAdmin]) {
    await expect(tab.locator('html')).toHaveAttribute('data-membership-changed', 'yes')
    await expect(tab.getByRole('dialog', { name: 'Mi perfil' })).toHaveCount(0)
    await press(tab, 'Mi perfil')
  }
  await expect(invite(oldAdmin)).toHaveCount(0)
  await expect(invite(newAdmin)).toBeVisible()
  await expect(oldAdmin.getByRole('button', { name: 'Salir de la familia', exact: true })).toBeEnabled()

  await test.step('Al reconectar se detecta la salida aunque siga pendiente una lectura anterior', async () => {
    const reads = await delayReads(oldAdmin, origin, ['view'])
    try {
      await reads.start()
      expect(reads.previous.get('view')?.view.status).toBe('active')
      expect((await diego({ type: 'leave', confirm: true })).view.status).toBe('inactive')
      await oldAdmin.evaluate(() => {
        window.dispatchEvent(new Event('online'))
        window.dispatchEvent(new Event('online'))
      })
      await expect(oldAdmin.getByRole('heading', { name: 'Tu historial se conserva' })).toBeVisible()
      expect(reads.counts.get('view')).toBe(2)
    } finally {
      await reads.finish()
    }
    await expect(oldAdmin.getByRole('button', { name: 'Mi perfil' })).toHaveCount(0)
    await expect(oldAdmin.getByText('Robles de prueba', { exact: true })).toHaveCount(0)
  })
})
