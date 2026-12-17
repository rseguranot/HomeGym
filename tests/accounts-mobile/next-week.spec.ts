import { expect, test, type APIRequestContext } from '@playwright/test'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'
import { shift } from '../../src/progress/core'
import { example } from '../domain/example'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

async function account(request: APIRequestContext, origin: string, sub: string) {
  const login = await request.post('/session', { headers: { origin }, data: { sub } })
  await expect(login).toBeOK()
  const headers = { origin, authorization: 'Bearer ' + (await login.json()).key }
  return async (data: AccountCommand): Promise<AccountResult> => {
    const response = await request.post('/account', { headers, data })
    await expect(response).toBeOK()
    return response.json()
  }
}

test('Julia revisa 35 platos y conserva la semana anterior al activar la próxima', async ({
  page, request, baseURL,
}) => {
  const owner = await account(request, baseURL!, 'lab-alex')
  const admin = await account(request, baseURL!, 'lab-julia')
  const invite = await owner({ type: 'invite', role: 'admin', email: 'julia@example.test' })
  await admin({ type: 'acceptInvite', token: invite.invitationToken!, age: example.age })
  const family = await admin({ type: 'createFamily', name: 'Caobas', household: 'Casa' })
  const draft = await admin({
    type: 'planner', revision: family.view.snapshot!.revision, timeZone: 'America/Santo_Domingo',
    action: { type: 'generate', answers: example },
  })
  const { view } = await admin({
    type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
  })
  const previous = view.snapshot!.active!
  const next = shift(previous.monday, 7)
  const before = await admin({ type: 'export' })

  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const monday = (date: string) => new RegExp('lunes\\D+' + Number(date.slice(-2)) + '\\b', 'i')
  const week = page.getByText(/^Semana del lunes/i)
  const preview = page.getByRole('dialog', { name: 'Próxima semana', exact: true })
  async function review() {
    await button('Preparar próxima semana').click()
    await expect(preview.getByRole('heading', { name: monday(next) })).toBeVisible()
    await expect(preview.locator('details')).toHaveCount(7)
    await expect(preview.locator('details p')).toHaveCount(35)
  }

  await page.goto('/')
  await page.getByLabel('Cuenta simulada').selectOption('lab-julia')
  await button('Entrar al laboratorio').click()
  await button('Progreso').click()
  await review()
  await preview.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await expect(preview).toBeHidden()
  await expect(week).toHaveText(monday(previous.monday))
  expect((await admin({ type: 'export' })).exported).toEqual(before.exported)

  await review()
  await preview.getByRole('button', { name: 'Activar próxima semana', exact: true }).click()
  await expect(preview).toBeHidden()
  await expect(page.getByRole('button', { name: monday(next), pressed: true })).toBeVisible()
  await page.reload()
  await button('Progreso').click()
  await expect(week).toHaveText(monday(next))
  await page.getByText('Semanas anteriores', { exact: true }).click()
  const archived = page.locator('details > summary').filter({ hasText: monday(previous.monday) })
  await expect(archived).toBeVisible()
  await archived.click()
  await expect(archived.locator('..').locator('p').first()).toBeVisible()
  await expect(archived.locator('..').locator('p')).toHaveCount(7)
  const { exported } = await admin({ type: 'export' })
  expect(exported).toMatchObject({
    snapshot: { active: { monday: next } },
    weeks: [{ active: previous }],
  })
})
