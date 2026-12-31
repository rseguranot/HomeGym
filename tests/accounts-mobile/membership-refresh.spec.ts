import { expect, test, type APIRequestContext, type Page, type Locator } from '@playwright/test'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'
import { example } from '../domain/example'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

async function login(request: APIRequestContext, origin: string, sub: string) {
  const session = await request.post(origin + '/session', { headers: { origin }, data: { sub } })
  expect(session.ok(), 'Sesión del laboratorio').toBe(true)
  const headers = { origin, authorization: 'Bearer ' + (await session.json()).key }
  return async (data: AccountCommand): Promise<AccountResult> => {
    const response = await request.post(origin + '/account', { headers, data })
    expect(response.ok(), data.type).toBe(true)
    return response.json()
  }
}

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true })
const kitchenPanel = (page: Page) => page.getByRole('dialog', { name: 'Compras del hogar', exact: true })
const jointList = (page: Page) => kitchenPanel(page).getByRole('region', { name: 'Lista conjunta', exact: true })

async function openKitchen(page: Page, portions: string) {
  await button(page, 'Alimentación').click()
  await expect(page.getByRole('heading', { name: 'Confirma tus porciones' })).toBeVisible()
  await page.getByLabel('Porciones por persona').fill(portions)
  await button(page, 'Confirmar porciones').click()
  await expect(page.getByLabel('Período del menú')).toBeVisible()
  await button(page, 'Compras').click()
  await button(page, 'Compra conjunta').click()
  return kitchenPanel(page)
}

function mealWrites(page: Page, origin: string) {
  const writes: string[] = []
  page.on('request', request => {
    if (request.url() !== origin + '/account' || request.method() !== 'POST') return
    const { type } = request.postDataJSON()
    if (type === 'saveMeal' || type === 'removeMeal') writes.push(type)
  })
  return writes
}

async function addMeal(page: Page, meal: string, kcal: string) {
  await button(page, 'Agregar comida').click()
  const editor = page.getByRole('dialog', { name: 'Agregar comida', exact: true })
  await editor.getByLabel('Plato', { exact: true }).fill(meal)
  await editor.getByLabel(/Kcal estimadas/).fill(kcal)
  await editor.getByLabel(/Revisé la porción/).check()
  await button(editor, 'Revisar comida').click()
  await button(page.getByRole('dialog', { name: 'Revisar comida', exact: true }), 'Confirmar comida').click()
}

async function authorizeDinner(page: Page, partner: string) {
  const kitchen = kitchenPanel(page)
  await kitchen.getByRole('checkbox', { name: partner, exact: true }).check()
  await kitchen.locator('summary').filter({ hasText: /^Turnos compartidos/ }).click()
  await kitchen.locator('label').filter({ hasText: /^Cena/ }).locator('select').selectOption('shared')
  await kitchen.getByRole('checkbox', { name: /Autorizo la compra conjunta/ }).check()
  await button(kitchen, 'Confirmar permiso').click()
  await expect(kitchen.getByText('Compras con ' + partner + '.', { exact: true })).toBeVisible()
}

test('cambiar de hogar retira compras, salir conserva el historial y eliminar la cuenta lo borra', async ({
  browser, browserName, page,
}) => {
  // Estos servidores también prueban recuperación. Pablo y Sol están libres allí.
  const origin = 'http://127.0.0.1:' + (browserName === 'webkit' ? 4202 : 4201)
  const remote = await browser.newContext()
  const reentry = await browser.newContext()
  const offline = await browser.newPage()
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
    for (const [actor, view] of [[sol, joined.view], [admin, adminView]] as const) {
      const draft = await actor({
        type: 'planner', revision: view.snapshot!.revision, timeZone: 'America/Santo_Domingo',
        action: { type: 'generate', answers: example },
      })
      await actor({ type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' } })
    }
    const memberId = joined.view.snapshot!.profile.id

    const solIn = (name: string) => page.getByRole('heading', { name, exact: true })
      .locator('..').getByText(/^Sol · /)
    const pablo = await remote.newPage()
    for (const [current, name] of [[page, 'sol'], [pablo, 'pablo']] as const) {
      await current.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'))
      await current.goto(origin)
      await current.getByLabel('Cuenta simulada').selectOption('lab-' + name)
      await button(current, 'Entrar al laboratorio').click()
    }
    await button(page, 'Familia').click()
    await expect(solIn(originalHome)).toBeVisible()
    await expect(solIn(newHome)).toHaveCount(0)
    await openKitchen(page, '1.5')
    await authorizeDinner(page, 'Pablo')
    await expect(jointList(page)).toHaveCount(0)
    await openKitchen(pablo, '1')
    await authorizeDinner(pablo, 'Sol')
    await button(kitchenPanel(page), 'Actualizar lista').click()
    for (const current of [page, pablo]) {
      await jointList(current).getByText(/Preparaciones de tus turnos/).click()
      await expect(jointList(current)).toContainText(/2[.,]5 porciones/)
    }

    const previousMeal = 'Desayuno del hogar anterior'
    const previousDiary = offline.getByRole('region', { name: 'Diario de comidas', exact: true })
    await test.step('Un segundo equipo guarda el desayuno sin conexión antes del traslado', async () => {
      await offline.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'))
      await offline.goto(origin)
      await offline.getByLabel('Cuenta simulada').selectOption('lab-sol')
      await button(offline, 'Entrar al laboratorio').click()
      await button(offline, 'Alimentación').click()
      await expect(offline.getByLabel('Período del menú')).toBeVisible()
      await offline.context().setOffline(true)
      await offline.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(offline.getByText(/^Sin conexión. Puedes confirmar comidas nuevas/)).toBeVisible()
      await addMeal(offline, previousMeal, '235')
      await expect(previousDiary).toContainText(previousMeal + ' · Pendiente')
      expect((await sol({ type: 'readDiary' })).diary?.entries).toEqual([])
      await page.bringToFront()
    })

    await admin({ type: 'move', memberId, householdId: destination.id })
    for (const actor of [sol, admin]) {
      const { kitchen } = await actor({ type: 'kitchen' })
      expect(kitchen?.share).toBeNull()
      expect(kitchen?.combined).toBeUndefined()
    }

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
    await expect(kitchenPanel(page)).toHaveCount(0)
    await expect(solIn(originalHome)).toHaveCount(0)
    await button(page, 'Familia').click()
    await expect(solIn(newHome)).toBeVisible()
    await expect(solIn(originalHome)).toHaveCount(0)
    await expect(button(page, 'Mi perfil')).toBeVisible()
    await expect(page.getByLabel('Cuenta simulada')).toHaveCount(0)
    const moved = await openKitchen(page, '1.5')
    await expect(moved.getByText('Para comprar juntos necesitas otra persona en este hogar.')).toBeVisible()
    await expect(moved.getByText(newHome, { exact: true })).toBeVisible()
    await expect(jointList(page)).toHaveCount(0)
    await button(moved, 'Cerrar').click()
    await button(kitchenPanel(pablo), 'Actualizar lista').click()
    await expect(kitchenPanel(pablo).getByText('Para comprar juntos necesitas otra persona en este hogar.')).toBeVisible()
    await expect(jointList(pablo)).toHaveCount(0)
    await expect(kitchenPanel(pablo)).not.toContainText('Sol')
    const conflict = offline.getByText('Revisar pendiente · ' + previousMeal, { exact: true })
    const oldWrites = mealWrites(offline, origin)
    await test.step('El traslado impide el envío incluso si el diario sigue vacío', async () => {
      await offline.bringToFront()
      await offline.context().setOffline(false)
      await offline.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(previousDiary).toHaveCount(0)
      await button(offline, 'Alimentación').click()
      await conflict.click()
      await expect(offline.getByText(/^Esta copia local queda fuera del total/)).toBeVisible()
      await expect(previousDiary).toHaveCount(0)
      expect((await sol({ type: 'readDiary' })).diary?.entries).toEqual([])
      expect(oldWrites).toEqual([])
      await conflict.click()
      await page.bringToFront()
    })
    const meal = 'Comida privada del ensayo'
    await addMeal(page, meal, '315')
    await expect(page.getByRole('region', { name: 'Diario de comidas', exact: true })).toContainText(meal)
    const savedDiary = (await sol({ type: 'readDiary' })).diary
    expect(savedDiary?.entries).toMatchObject([{ title: meal, estimatedKcal: 315 }])
    await test.step('La copia del hogar anterior se revisa sin reenviar ni reemplazar la comida actual', async () => {
      await offline.bringToFront()
      await offline.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(previousDiary).toContainText(meal)
      await expect(previousDiary).toContainText('315 kcal estimadas')
      await expect(previousDiary).not.toContainText(previousMeal)
      await conflict.click()
      await offline.getByText('Descartar copia pendiente', { exact: true }).click()
      await button(offline, 'Confirmar descarte local').click()
      await expect(conflict).toHaveCount(0)
      await expect(previousDiary).toContainText(meal)
      expect(oldWrites).toEqual([])
      expect((await sol({ type: 'readDiary' })).diary).toEqual(savedDiary)
      for (const actor of [sol, admin]) {
        const { kitchen } = await actor({ type: 'kitchen' })
        expect(kitchen?.share).toBeNull()
        expect(kitchen?.combined).toBeUndefined()
      }
      await page.bringToFront()
    })
    const savedPlan = (await sol({ type: 'view' })).view.snapshot?.active
    expect(savedPlan).toBeDefined()
    await button(page, 'Familia').click()

    const departed = await sol({ type: 'leave', confirm: true })
    expect(departed.view.status).toBe('inactive')
    const denial = page.waitForResponse(response => response.url() === origin + '/coach' &&
      response.request().method() === 'POST' && response.status() === 403)
    await button(page, 'Hablar con Sofía').click()
    await denial
    await expect(page.getByRole('heading', { name: 'Tu historial se conserva' })).toBeVisible()
    await expect(solIn(newHome)).toHaveCount(0)
    await expect(button(page, 'Mi perfil')).toHaveCount(0)
    await expect(page.getByLabel('Cuenta simulada')).toHaveCount(0)
    const reusable = (await admin({ type: 'view' })).view.family!
    expect(reusable.members.map(({ id }) => id)).not.toContain(memberId)

    const other = await reentry.newPage()
    await other.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'))
    await other.goto(origin + '/#invite=' + invitation.invitationToken)
    await other.getByLabel('Cuenta simulada').selectOption('lab-sol')
    await button(other, 'Entrar al laboratorio').click()
    const age = other.getByLabel('Edad en años cumplidos')
    await expect(age).toHaveValue(String(example.age))
    await expect(age).not.toBeEditable()
    await button(other, 'Aceptar invitación').click()
    await expect(other.getByRole('alert')).toContainText('No se pudo aceptar la invitación')

    const renewed = await admin({
      type: 'invite', role: 'member', email: 'sol@example.test', householdId: destination.id,
    })
    expect(renewed.invitationToken).toBeTruthy()
    expect(renewed.invitationToken).not.toBe(invitation.invitationToken)
    await other.goto(origin + '/#invite=' + renewed.invitationToken)
    await expect(age).toHaveValue(String(example.age))
    const accepted = other.waitForResponse(response => response.url() === origin + '/account' &&
      response.request().method() === 'POST' && response.request().postDataJSON()?.type === 'acceptInvite')
    await button(other, 'Aceptar invitación').click()
    const response = await accepted
    expect(response.status()).toBe(200)
    const { view: back }: AccountResult = await response.json()
    expect(back.snapshot?.profile.id).toBe(memberId)
    expect(back.snapshot?.active).toEqual(savedPlan)
    expect(back.family?.members).toHaveLength(reusable.members.length + 1)
    expect(back.family?.members.filter(({ id }) => id === memberId)).toMatchObject([{ householdId: destination.id }])
    expect((await sol({ type: 'readDiary' })).diary).toEqual(savedDiary)
    await button(other, 'Alimentación').click()
    await expect(other.getByRole('region', { name: 'Diario de comidas', exact: true })).toContainText(meal)

    const pending = 'Corrección privada del perfil anterior'
    const localDiary = page.getByRole('region', { name: 'Diario de comidas', exact: true })
    await test.step('El primer equipo recupera el mismo perfil y guarda una corrección sin conexión', async () => {
      await page.bringToFront()
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await button(page, 'Alimentación').click()
      await expect(localDiary).toContainText(meal)
      await page.context().setOffline(true)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(page.getByText(/^Sin conexión. Puedes confirmar comidas nuevas/)).toBeVisible()
      await localDiary.getByRole('button').filter({ hasText: meal }).click()
      const edit = page.getByRole('dialog', { name: 'Editar comida', exact: true })
      await edit.getByLabel('Plato', { exact: true }).fill(pending)
      await edit.getByLabel(/Revisé la porción/).check()
      await button(edit, 'Revisar comida').click()
      await button(page.getByRole('dialog'), 'Confirmar cambios').click()
      await expect(localDiary).toContainText(pending + ' · Pendiente')
      expect((await sol({ type: 'readDiary' })).diary).toEqual(savedDiary)
    })

    await test.step('Eliminar la cuenta exige confirmar y una invitación posterior crea otro perfil', async () => {
      await other.bringToFront()
      await button(other, 'Mi perfil').click()
      await button(other, 'Eliminar mi cuenta').click()
      const deletion = other.getByRole('dialog', { name: 'Eliminar mi cuenta', exact: true })
      const erase = button(deletion, 'Eliminar definitivamente')
      await expect(erase).toBeDisabled()
      await deletion.getByRole('checkbox', { name: 'Entiendo que perderé mi historial de forma permanente.' }).check()
      const confirmed = other.waitForResponse(result => result.url() === origin + '/account' &&
        result.request().method() === 'POST' && result.request().postDataJSON()?.type === 'delete')
      await erase.click()
      const receipt = await confirmed
      expect(receipt.status()).toBe(200)
      expect(receipt.request().postDataJSON()).toEqual({ type: 'delete', confirm: true })
      expect(await receipt.json()).toMatchObject({ deletedProfileId: memberId, view: { status: 'invitedOnly' } })
      await expect(other.getByLabel('Cuenta simulada')).toBeVisible()
      const afterDeletion = (await sol({ type: 'view' })).view
      expect(afterDeletion.status).toBe('invitedOnly')
      expect(afterDeletion).not.toHaveProperty('snapshot')
      expect(afterDeletion).not.toHaveProperty('family')
      expect((await admin({ type: 'view' })).view.family?.members).toEqual(reusable.members)

      const fresh = await admin({
        type: 'invite', role: 'member', email: 'sol@example.test', householdId: destination.id,
      })
      await other.goto(origin + '/#invite=' + fresh.invitationToken)
      await other.getByLabel('Cuenta simulada').selectOption('lab-sol')
      await button(other, 'Entrar al laboratorio').click()
      await expect(age).toHaveValue('')
      await age.fill(String(example.age))
      await button(other, 'Aceptar invitación').click()
      await expect(other.getByRole('radio', { name: 'Femenino', exact: true })).toBeVisible()
      const { view: created, exported } = await sol({ type: 'export' })
      const newId = created.snapshot?.profile.id
      expect(newId).toBeTruthy()
      expect(newId).not.toBe(memberId)
      expect(created.snapshot?.active).toBeUndefined()
      expect(created.family?.members).toHaveLength(reusable.members.length + 1)
      expect(created.family?.members.find(({ id }) => id === newId)?.householdId).toBe(destination.id)
      expect(exported).not.toHaveProperty('diary')
      expect(exported).not.toHaveProperty('weeks')
      expect(exported).not.toHaveProperty('workouts')
      const draft = await sol({
        type: 'planner', revision: created.snapshot!.revision, timeZone: 'America/Santo_Domingo',
        action: { type: 'generate', answers: example },
      })
      await sol({ type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' } })
      expect((await sol({ type: 'readDiary' })).diary?.entries).toEqual([])
    })

    await test.step('Al reconectar, la corrección pendiente no pasa al nuevo perfil con el mismo correo', async () => {
      const writes = mealWrites(page, origin)
      await page.bringToFront()
      await page.context().setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(localDiary).toHaveCount(0)
      await button(page, 'Alimentación').click()
      await expect(page.getByRole('heading', { name: 'Confirma tus porciones' })).toBeVisible()
      await button(page, 'Confirmar porciones').click()
      await expect(page.getByLabel('Período del menú')).toBeVisible()
      await expect(localDiary).toHaveCount(0)
      await expect(page.getByText(/Corrección privada|Comida privada|Pendientes de sincronizar/)).toHaveCount(0)
      expect((await sol({ type: 'readDiary' })).diary?.entries).toEqual([])
      expect(writes).toEqual([])
    })
  } finally {
    await Promise.all([remote.close(), reentry.close(), offline.close()])
  }
})
