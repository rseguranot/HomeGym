import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { workoutReport } from '../../src/integration/sync'
import { startSession, stepSession } from '../../src/training'
import { example } from '../domain/example'

const feeling = 'Comentario privado de la sesión de prueba'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const board = (page: Page) => page.getByRole('dialog', { name: 'Actividad familiar' })
const member = (page: Page, name: string) => board(page).getByRole('region', { name, exact: true })

async function account(request: APIRequestContext, origin: string, name: string) {
  const login = await request.post('/session', { headers: { origin }, data: { sub: 'lab-' + name } })
  await expect(login).toBeOK()
  const headers = { origin, authorization: 'Bearer ' + (await login.json()).key }
  const post = (data: AccountCommand) => request.post('/account', { headers, data })
  async function send(data: AccountCommand): Promise<AccountResult> {
    const response = await post(data)
    await expect(response).toBeOK()
    return response.json()
  }
  return { send, post }
}

async function prepareFamilies(request: APIRequestContext, origin: string) {
  // Alex solo autoriza administradores. Su propia familia queda disponible para family.spec.ts.
  const owner = await account(request, origin, 'alex')
  async function create(name: string, family: string) {
    const admin = await account(request, origin, name)
    const invite = await owner.send({ type: 'invite', role: 'admin', email: name + '@example.test' })
    await admin.send({ type: 'acceptInvite', token: invite.invitationToken!, age: 25 })
    await admin.send({ type: 'createFamily', name: family, household: 'Casa' })
    return admin
  }
  const mar = await create('mar', 'Ceibas')
  const luis = await create('luis', 'Palmas')
  const eva = await account(request, origin, 'eva')
  const invite = await mar.send({ type: 'invite', role: 'member', email: 'eva@example.test' })
  await eva.send({ type: 'acceptInvite', token: invite.invitationToken!, age: 16 })
  const draft = await eva.send({
    type: 'planner', revision: 0, timeZone: 'America/Santo_Domingo',
    action: { type: 'generate', answers: { ...example, age: 16 } },
  })
  const { view } = await eva.send({
    type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
  })
  const id = view.snapshot!.profile.id
  const plan = prepareAccountWorkout(view, view.snapshot!.active!.monday, { minutes: 2 })
  // El servidor decide la semana. El reloj del proceso de pruebas podría ir adelantado.
  const end = Date.parse(view.snapshot!.active!.monday + 'T00:00:00-04:00')
  const { session } = stepSession(startSession(id, plan, end - plan.durationMs), {
    type: 'command', id: 'cierre', source: 'touch', atMs: end,
    command: { type: 'feedback', feedback: { difficulty: 'Adecuada', feeling } },
  })
  const idempotencyKey = 'cierre-de-eva'
  const report = workoutReport(id, { session, idempotencyKey })
  expect(report.blockIndex).toBe(plan.blocks.length)
  const saved = await eva.send({ type: 'recordWorkout', idempotencyKey, report })
  expect(saved.receipt?.workoutId).toBe(report.workoutId)
  const published = await eva.send({ type: 'familyBoard' })
  expect(published.board?.members.find(row => row.id === id)?.sessions).toHaveLength(1)
  return { eva, mar, luis }
}

async function showBoard(page: Page, from: 'Familia' | 'Mi perfil') {
  await button(page, from).click()
  await button(page, 'Ver actividad familiar').click()
  await expect(board(page).getByText(/^Semana del lunes/i)).toBeVisible()
}

async function openBoard(page: Page, name: string, from: 'Familia' | 'Mi perfil') {
  await page.getByLabel('Cuenta simulada').selectOption('lab-' + name)
  await button(page, 'Entrar al laboratorio').click()
  await showBoard(page, from)
}

test('el tablón comparte el ánimo y protege los registros de una adolescente', async ({
  page, browser, request, baseURL,
}) => {
  const accounts = await prepareFamilies(request, baseURL!)
  const eva = await browser.newPage()
  try {
    await eva.goto(baseURL!)
    await openBoard(eva, 'eva', 'Familia')
    const own = member(eva, 'Eva')
    await expect(own.getByText(/2 min · Reacciones \(0\)$/)).toBeVisible()
    await board(eva).getByRole('button', { name: 'Cerrar', exact: true }).click()
    await button(eva, 'Progreso').click()
    const journal = eva.getByRole('region', { name: 'Peso y medidas', exact: true })
    for (const [offset, weight, waist] of [[1, '131.7', '73.4'], [0, '132.6', '74.8']] as const) {
      await journal.getByRole('button', { name: 'Registrar peso y medidas', exact: true }).click()
      const editor = eva.getByRole('dialog', { name: 'Registrar peso y medidas' })
      const date = editor.getByLabel('Fecha', { exact: true })
      if (offset) {
        const yesterday = new Date((await date.inputValue()) + 'T12:00:00Z')
        yesterday.setUTCDate(yesterday.getUTCDate() - offset)
        await date.fill(yesterday.toISOString().slice(0, 10))
      }
      await editor.getByLabel('Peso (lb)', { exact: true }).fill(weight)
      await editor.getByLabel('Cintura (cm)', { exact: true }).fill(waist)
      await editor.getByRole('button', { name: 'Guardar registro', exact: true }).click()
      await expect(journal.getByText('Registro guardado.', { exact: true })).toBeVisible()
    }
    await expect(journal.getByRole('heading', { name: 'Tendencias' })).toHaveCount(0)
    await journal.getByText('Historial de peso y medidas (2)', { exact: true }).click()
    await expect(journal.getByRole('button', { name: 'Ver y editar', exact: true })).toHaveCount(2)
    const { journal: saved } = await accounts.eva.send({ type: 'readJournal' })
    expect(saved?.records).toMatchObject([
      { adult: false, weight: { unit: 'lb', value: 131.7 }, measures: { waist: 73.4 } },
      { adult: false, weight: { unit: 'lb', value: 132.6 }, measures: { waist: 74.8 } },
    ])
    expect((await accounts.mar.send({ type: 'readJournal' })).journal?.records).toEqual([])
    const { board: before } = await accounts.mar.send({ type: 'familyBoard' })
    await accounts.mar.send({ type: 'saveJournal', revision: 0,
      day: { date: before!.today, weight: { unit: 'lb', value: 161.2 }, measures: { waist: 81.3 } } })
    const { board: familyActivity } = await accounts.eva.send({ type: 'familyBoard' })
    expect(familyActivity?.members.find(row => row.name === 'Eva')?.sessions).toHaveLength(1)
    expect(familyActivity?.members.find(row => row.name === 'Eva')).not.toHaveProperty('weight')
    expect(familyActivity?.members.find(row => row.name === 'Mar')?.weight).toEqual({
      unit: 'lb', initial: { value: 161.2 }, current: { value: 161.2 },
      thisWeek: 'Sin registro', sinceStart: 'Sin registro',
    })
    expect((await accounts.luis.send({ type: 'familyBoard' })).board?.members.map(row => row.name)).toEqual(['Luis'])
    expect(JSON.stringify(familyActivity)).not.toMatch(/measures|81\.3|73\.4|74\.8|\b131\.7\b|\b132\.6\b/i)
    await showBoard(eva, 'Familia')

    await page.goto('/')
    await openBoard(page, 'mar', 'Mi perfil')
    const activity = member(page, 'Eva')
    await expect(activity.getByText('1 sesión · 2 min')).toBeVisible()
    await expect(member(page, 'Mar')).toContainText('Sin sesiones esta semana.')
    await expect(member(page, 'Mar').getByText('161.2 lb')).toHaveCount(2)
    await expect(member(page, 'Mar').getByText('Sin registro')).toHaveCount(2)
    await expect(board(page)).not.toContainText(feeling)
    await expect(board(page)).not.toContainText(/@example\.test/i)
    await expect(activity).not.toContainText(/peso|\blb\b|\bkg\b/i)
    await expect(board(page)).not.toContainText(/13[12][.,][67]|7[34][.,][48]|\bcm\b/i)
    await activity.getByText(/2 min · Reacciones \(0\)$/).click()
    const applause = activity.getByRole('button', { name: 'Aplausos', exact: true })
    let reactionWrites = 0
    await page.route('**/account', async route => {
      if (route.request().method() !== 'POST' || route.request().postDataJSON().type !== 'support') {
        await route.continue()
        return
      }
      reactionWrites++
      const saved = await route.fetch({ maxRetries: 0 })
      await expect(saved).toBeOK()
      await route.abort('failed')
    })
    const sent = page.waitForRequest(r => r.url().endsWith('/account') && r.postDataJSON().type === 'support')
    await applause.click()
    await expect(board(page).getByRole('status')).toHaveText('Reacción enviada.')
    const received = activity.getByText(/2 min · Reacciones \(1\)$/)
    await expect(received).toBeVisible()
    if (!await applause.isVisible()) await received.click()
    await expect(applause).toBeDisabled()
    await expect(applause).toHaveAttribute('aria-pressed', 'true')
    await expect(activity.getByText('Mar · Aplausos')).toBeVisible()
    expect(reactionWrites).toBe(1)

    const { targetId } = (await sent).postDataJSON()
    const denied = await accounts.luis.post({ type: 'support', targetId, support: '💪' })
    expect(denied.status()).toBe(403)
    const refreshed = eva.waitForResponse(r => r.url().endsWith('/account') &&
      r.request().method() === 'POST' && r.request().postDataJSON().type === 'familyBoard')
    await eva.evaluate(() => window.dispatchEvent(new Event('focus')))
    expect((await refreshed).status()).toBe(200)
    await own.getByText(/2 min · Reacciones \(1\)$/).click()
    await expect(own.getByText('Mar · Aplausos')).toBeVisible()
    await expect(own.getByRole('button', { name: 'Aplausos', exact: true })).toBeEnabled()

    await accounts.eva.send({ type: 'leave', confirm: true })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(activity).toHaveCount(0)
    await expect(member(page, 'Mar')).toContainText('Sin sesiones esta semana.')
    await expect(board(page)).toBeVisible()

    await board(page).getByRole('button', { name: 'Cerrar', exact: true }).click()
    await button(page, 'Cerrar sesión').click()
    await openBoard(page, 'luis', 'Mi perfil')
    await expect(member(page, 'Luis')).toContainText('Sin sesiones esta semana.')
    await expect(board(page).getByRole('region')).toHaveCount(1)
    await expect(board(page)).not.toContainText(/Eva|Mar · Aplausos|Reacciones/)
  } finally {
    await eva.close()
  }
})
