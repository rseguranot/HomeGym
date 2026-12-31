import { expect, test } from '@playwright/test'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'
import type { CoachCommand, CoachResult } from '../../src/contracts/coach'
import { example } from '../domain/example'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('Pablo revisa y descarta una rutina de piernas sin gastar presupuesto ni cambiar su plan', async ({
  page, request, baseURL,
}) => {
  const origin = baseURL!

  async function login(sub: string) {
    const session = await request.post('/session', { headers: { origin }, data: { sub } })
    await expect(session).toBeOK()
    const headers = { origin, authorization: 'Bearer ' + (await session.json()).key }
    return {
      async account(data: AccountCommand): Promise<AccountResult> {
        const response = await request.post('/account', { headers, data })
        await expect(response).toBeOK()
        return response.json()
      },
      async coach(data: CoachCommand): Promise<CoachResult> {
        const response = await request.post('/coach', { headers, data })
        await expect(response).toBeOK()
        return response.json()
      },
    }
  }

  const owner = await login('lab-alex')
  // Una ejecución enfocada empieza con el laboratorio vacío.
  let { view: ownerView } = await owner.account({ type: 'view' })
  if (ownerView.status === 'needsFamily') {
    ownerView = (await owner.account({ type: 'createFamily', name: 'Cedros', household: 'Casa' })).view
  }
  if (!ownerView.snapshot?.active) {
    const ownerDraft = await owner.account({
      type: 'planner', revision: ownerView.snapshot!.revision, timeZone: 'America/Santo_Domingo',
      action: { type: 'generate', answers: example },
    })
    await owner.account({
      type: 'planner', revision: ownerDraft.view.snapshot!.revision, action: { type: 'accept' },
    })
  }
  const invite = await owner.account({ type: 'invite', role: 'admin', email: 'pablo@example.test' })
  const pablo = await login('lab-pablo')
  await pablo.account({ type: 'acceptInvite', token: invite.invitationToken!, age: example.age })
  const family = await pablo.account({ type: 'createFamily', name: 'Palmas', household: 'Casa' })
  const draft = await pablo.account({
    type: 'planner', revision: family.view.snapshot!.revision, timeZone: 'America/Santo_Domingo',
    action: { type: 'generate', answers: example },
  })
  const { view } = await pablo.account({
    type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
  })
  const snapshot = view.snapshot!
  const date = snapshot.active!.monday
  const initialBudget = (await owner.coach({ type: 'status' })).budget
  expect(initialBudget?.global.available).toBeGreaterThan(0)

  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const monday = page.locator('.calendar').getByRole('button', {
    name: new RegExp('^lunes\\D+' + Number(date.slice(-2)) + '\\b', 'i'),
  })
  const focus = page.getByText('Enfoque en piernas', { exact: true })
  const exercises = page.getByText(/^\d+\.\s+/)
  const question = 'Quiero piernas 20 minutos sin equipo'
  await page.goto('/')
  await page.getByLabel('Cuenta simulada').selectOption('lab-pablo')
  await button('Entrar al laboratorio').click()
  await monday.click()
  await button('Entrenamiento').click()
  await expect(button('Empezar entrenamiento')).toBeEnabled()
  await expect(exercises.first()).toBeVisible()
  const original = await exercises.allTextContents()

  await button('Hablar con Sofía').click()
  const chat = page.getByRole('dialog')
  await chat.getByLabel('Pregunta sobre tu plan').fill(question)
  const [preview] = await Promise.all([
    page.waitForResponse(response =>
      response.url() === origin + '/coach' && response.request().method() === 'POST' &&
      response.request().postDataJSON()?.text === question),
    button('Consultar').click(),
  ])
  expect(preview.status()).toBe(200)
  expect(preview.request().postDataJSON()).toEqual({
    type: 'previewRoutine', text: question, date, revision: snapshot.revision,
  })
  await expect(chat.getByRole('status')).toContainText(/Enfoque en piernas.*20 minutos sin equipo/)
  await button('Revisar en Entrenamiento').click()
  await expect(monday).toHaveAttribute('aria-pressed', 'true')
  await expect(button('Entrenamiento')).toHaveAttribute('aria-current', 'page')
  await expect(focus).toBeVisible()
  await expect(page.getByText(/^20 minutos · 7:30 AM · /)).toBeVisible()
  await expect(button('Empezar entrenamiento')).toBeEnabled()
  await expect(exercises).not.toHaveText(original)
  expect((await pablo.account({ type: 'view' })).view.snapshot).toEqual(snapshot)

  await button('Volver a la rutina original').click()
  await expect(focus).toHaveCount(0)
  await expect(exercises).toHaveText(original)
  await expect(button('Empezar entrenamiento')).toBeEnabled()
  expect((await pablo.account({ type: 'view' })).view.snapshot).toEqual(snapshot)
  expect((await owner.coach({ type: 'status' })).budget).toEqual(initialBudget)
})
