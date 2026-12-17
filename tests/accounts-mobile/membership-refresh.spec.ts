import { expect, test, type APIRequestContext } from '@playwright/test'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'
import { example } from '../domain/example'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

async function login(request: APIRequestContext, origin: string, sub: string) {
  const session = await request.post(origin + '/session', { headers: { origin }, data: { sub } })
  await expect(session).toBeOK()
  const headers = { origin, authorization: 'Bearer ' + (await session.json()).key }
  return async (data: AccountCommand): Promise<AccountResult> => {
    const response = await request.post(origin + '/account', { headers, data })
    await expect(response).toBeOK()
    return response.json()
  }
}

test('Sol ve su nuevo hogar y pierde el acceso al salir desde otro dispositivo', async ({
  browser, browserName, page,
}) => {
  // Estos servidores también prueban recuperación. Pablo y Sol están libres allí.
  const origin = 'http://127.0.0.1:' + (browserName === 'webkit' ? 4202 : 4201)
  const remote = await browser.newContext()
  try {
    const owner = await login(remote.request, origin, 'lab-alex')
    const admin = await login(remote.request, origin, 'lab-pablo')
    const authorization = await owner({ type: 'invite', role: 'admin', email: 'pablo@example.test' })
    await admin({ type: 'acceptInvite', token: authorization.invitationToken!, age: example.age })
    const originalHome = 'Casa del Este'
    const newHome = 'Casa del Oeste'
    await admin({ type: 'createFamily', name: 'Familia Robles', household: originalHome })
    const { view: adminView } = await admin({ type: 'addHousehold', name: newHome })
    const initial = adminView.family!.households.find(({ name }) => name === originalHome)!
    const destination = adminView.family!.households.find(({ name }) => name === newHome)!

    const invitation = await admin({
      type: 'invite', role: 'member', email: 'sol@example.test', householdId: initial.id,
    })
    const sol = await login(remote.request, origin, 'lab-sol')
    const joined = await sol({ type: 'acceptInvite', token: invitation.invitationToken!, age: example.age })
    const draft = await sol({
      type: 'planner', revision: joined.view.snapshot!.revision, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers: example },
    })
    const { view: active } = await sol({
      type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
    })
    const memberId = active.snapshot!.profile.id

    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const solIn = (name: string) => page.getByRole('heading', { name, exact: true })
      .locator('..').getByText(/^Sol · /)
    await page.goto(origin)
    await page.getByLabel('Cuenta simulada').selectOption('lab-sol')
    await button('Entrar al laboratorio').click()
    await button('Familia').click()
    await expect(solIn(originalHome)).toBeVisible()
    await expect(solIn(newHome)).toHaveCount(0)

    await admin({ type: 'move', memberId, householdId: destination.id })
    await expect(solIn(originalHome)).toBeVisible()

    const [refresh] = await Promise.all([
      page.waitForResponse(response =>
        response.url() === origin + '/account' && response.request().method() === 'POST' &&
        response.request().postDataJSON()?.type === 'view'),
      page.evaluate(() => {
        document.dispatchEvent(new Event('visibilitychange'))
        window.dispatchEvent(new Event('focus'))
      }),
    ])
    expect(refresh.status()).toBe(200)
    const refreshed: AccountResult = await refresh.json()
    expect(refreshed.view.family?.members.find(({ id }) => id === memberId)?.householdId).toBe(destination.id)
    await expect(solIn(originalHome)).toHaveCount(0)
    await button('Familia').click()
    await expect(solIn(newHome)).toBeVisible()
    await expect(solIn(originalHome)).toHaveCount(0)
    await expect(button('Mi perfil')).toBeVisible()
    await expect(page.getByLabel('Cuenta simulada')).toHaveCount(0)

    const departed = await sol({ type: 'leave', confirm: true })
    expect(departed.view.status).toBe('inactive')
    const denial = page.waitForResponse(response => response.url() === origin + '/coach' &&
      response.request().method() === 'POST' && response.status() === 403)
    await button('Hablar con Sofía').click()
    await denial
    await expect(page.getByRole('heading', { name: 'Tu historial se conserva' })).toBeVisible()
    await expect(solIn(newHome)).toHaveCount(0)
    await expect(button('Mi perfil')).toHaveCount(0)
    await expect(page.getByLabel('Cuenta simulada')).toHaveCount(0)
  } finally {
    await remote.close()
  }
})
