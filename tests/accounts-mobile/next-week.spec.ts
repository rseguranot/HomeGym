import { expect, test, type APIRequestContext, type Locator } from '@playwright/test'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { workoutReport } from '../../src/integration/sync'
import { shift } from '../../src/progress/core'
import { startSession, stepSession } from '../../src/training'
import { example } from '../domain/example'
import { selectTime } from '../time-field'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

const weeklyQuestion = '¿Cómo voy esta semana?'
const privateNote = 'Tuve que salir.'

async function ask(chat: Locator, text: string) {
  const question = chat.getByLabel('Pregunta sobre tu plan')
  await question.fill(text)
  await chat.getByRole('button', { name: 'Consultar', exact: true }).click()
  await expect(question).toHaveValue('')
  await expect(chat.getByRole('button', { name: 'Escuchar respuesta' })).toBeVisible()
}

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
  page, request, baseURL, browser,
}) => {
  test.setTimeout(90_000)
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

  // Los cierres vienen de otra instalación. El navegador de Julia aún no tiene sesiones.
  const routines = previous.days.filter(day => day.workout).slice(0, 2)
  const now = Date.now()
  for (const [index, { date }] of routines.entries()) {
    const plan = prepareAccountWorkout(view, date)
    const atMs = Math.min(Date.parse(date + 'T07:30:00-04:00'), now - (2 - index) * 60_000)
    let session = startSession(previous.profileId, plan, atMs - 60_000)
    const feedback = { difficulty: 'Adecuada', shortOnTime: true, feeling: privateNote } as const
    for (const command of [{ type: 'finish' }, { type: 'confirm' }, { type: 'feedback', feedback }] as const) {
      session = stepSession(session, { type: 'command', id: command.type, source: 'touch', atMs, command }).session
    }
    const idempotencyKey = 'cierre-julia-' + date
    const report = workoutReport(previous.profileId, { session, idempotencyKey })
    const saved = await admin({ type: 'recordWorkout', idempotencyKey, report })
    expect(saved.receipt?.workoutId).toBe(plan.workoutId)
  }

  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const monday = (date: string) => new RegExp('lunes\\D+' + Number(date.slice(-2)) + '\\b', 'i')
  const week = page.getByText(/^Semana del lunes/i)
  const preview = page.getByRole('dialog', { name: 'Próxima semana', exact: true })
  const sessions = (minutes: number) => preview.locator('summary').filter({ hasText: '· ' + minutes + ' min ·' })
  const shorter = preview.getByRole('button', { name: 'Probar 15 minutos esta semana', exact: true })

  async function checkProgress(start: string, partials: 0 | 2) {
    await button('Progreso').click()
    await expect(week).toHaveText(monday(start))
    await expect(page.getByText('Sesiones de este dispositivo y de tu cuenta', { exact: true })).toBeVisible()
    await expect(page.getByText('0 de 3 sesiones completadas', { exact: true })).toBeVisible()
    await expect(page.getByText('0 % del plan · ' + partials + ' con cierre anticipado', { exact: true })).toBeVisible()
    const time = page.getByText(/^Tiempo con descansos · /)
    const rows = page.getByText(/· Cierre anticipado · /)
    await expect(rows).toHaveCount(partials)
    if (partials) {
      await expect(time).toBeVisible()
      await expect(time).toHaveText('Tiempo con descansos · 2 min 0 s')
      await expect(rows.filter({ hasText: /^lunes.*· 10 repeticiones$/i })).toBeVisible()
      await expect(rows.filter({ hasText: /^miércoles.*· 10 repeticiones$/i })).toBeVisible()
    } else {
      await expect(page.getByText('Aún no hay entrenamientos registrados.', { exact: true })).toBeVisible()
      await expect(time).toHaveCount(0)
    }
  }

  async function review() {
    await button('Preparar próxima semana').click()
    await expect(preview.getByRole('heading', { name: monday(next) })).toBeVisible()
    await expect(preview.locator('details')).toHaveCount(7)
    await expect(preview.locator('details > p')).toHaveCount(35)
    await expect(sessions(20)).toHaveCount(3)
    await expect(shorter).toBeVisible()
  }

  await page.goto('/')
  await page.getByLabel('Cuenta simulada').selectOption('lab-julia')
  await button('Entrar al laboratorio').click()
  await button('Hablar con Sofía').click()
  const firstChat = page.getByRole('dialog')
  await ask(firstChat, weeklyQuestion)
  const firstReply = firstChat.getByRole('status')
  for (const detail of [
    '0 de 3 sesiones completadas', '2 parciales', '20 repeticiones', '2 min 0 s',
    '0 de 35 comidas registradas', '15 minutos',
  ]) {
    await expect(firstReply).toContainText(detail)
  }
  await expect(firstReply).not.toContainText(privateNote)
  await ask(firstChat, '¿Qué rutina me toca el lunes?')
  await expect(firstReply).toContainText(/\blunes\b/i)
  await expect(firstReply).toContainText('Cierre anticipado')
  await expect(firstReply).toContainText(/\b10 repeticiones\b/)
  await expect(firstReply).toContainText(/\b1 min 0 s\b/)
  await expect(firstReply).not.toContainText(privateNote)
  await expect(firstReply).not.toContainText('Empiezas con')
  await firstChat.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await checkProgress(previous.monday, 2)
  await page.reload()
  await checkProgress(previous.monday, 2)

  await button('Inicio').click()
  await button('Mis recordatorios').click()
  const reminders = page.getByRole('dialog', { name: 'Mis recordatorios' })
  await reminders.getByRole('checkbox', { name: 'Desayuno', exact: true }).check()
  await reminders.getByLabel('Hora de desayuno · minutos').selectOption('35')
  await reminders.locator('summary').filter({ hasText: 'Horas de silencio' }).click()
  await reminders.getByRole('switch', { name: 'Silencio activado' }).check()
  await reminders.getByLabel('Desde · hora').selectOption('11')
  await reminders.getByLabel('Desde · minutos').selectOption('40')
  const silence = { start: '23:40', end: '07:00' }
  const initialReminders = (await admin({ type: 'readReminders' })).reminders!
  let reminderWrites = 0
  await page.route('**/account', async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON().type !== 'saveReminders') {
      await route.continue()
      return
    }
    reminderWrites++
    await expect(await route.fetch({ maxRetries: 0 })).toBeOK()
    await route.abort('failed')
  })
  await button('Guardar avisos').click()
  await expect(reminders).toBeHidden()
  expect(reminderWrites).toBe(1)
  expect((await admin({ type: 'readReminders' })).reminders).toEqual({
    revision: initialReminders.revision + 1,
    preferences: { ...initialReminders.preferences, quietHours: silence, mealTimes: { Desayuno: '08:35' } },
  })
  await page.context().setOffline(true)
  const changedReminders = (await admin({
    type: 'saveReminders', revision: initialReminders.revision + 1,
    preferences: { ...initialReminders.preferences, quietHours: silence, workout: false, mealTimes: { Desayuno: '08:50' } },
  })).reminders!
  const reloadedReminders = page.waitForResponse(response => response.url().endsWith('/account') &&
    response.request().method() === 'POST' && response.request().postDataJSON().type === 'readReminders' && response.ok())
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  expect((await (await reloadedReminders).json()).reminders).toEqual(changedReminders)
  await button('Mis recordatorios').click()
  await expect(reminders.getByRole('checkbox', { name: 'Entrenamiento', exact: true })).not.toBeChecked()
  await expect(reminders.getByLabel('Hora de desayuno · minutos')).toHaveValue('50')
  await reminders.getByRole('button', { name: 'Cerrar', exact: true }).click()
  expect(reminderWrites).toBe(1)
  const before = await admin({ type: 'export' })
  const firstDay = page.getByRole('button', { name: monday(previous.monday) })
  await firstDay.click()
  await button('Entrenamiento').click()
  await expect(firstDay).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('Cierre anticipado · 10 repeticiones', { exact: true })).toBeVisible()
  await expect(page.getByText('Tiempo con descansos · 1 min 0 s', { exact: true })).toBeVisible()
  await expect(button('Empezar entrenamiento')).toHaveCount(0)
  await expect(page.getByText('Ajustar solo esta sesión', { exact: true })).toHaveCount(0)

  // El otro dispositivo inicia el viernes mientras Julia está viendo la rutina.
  await page.getByRole('button', { name: /^viernes/i }).click()
  const begin = button('Empezar entrenamiento')
  await expect(begin).toBeEnabled()
  const reserved = await admin({
    type: 'reserveWorkout', workoutId: previous.days[4].workout!.id,
    revision: previous.revision, device: '11111111-1111-4111-8111-111111111111',
  })
  expect(reserved.workoutReserved).toBe(true)
  await begin.click()
  await expect(page.getByText(/Ya hay una sesión de esta rutina en otro dispositivo/)).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Entrenamiento guiado' })).toHaveCount(0)
  await button('Progreso').click()
  await review()
  await preview.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await expect(preview).toBeHidden()
  await expect(week).toHaveText(monday(previous.monday))
  expect((await admin({ type: 'export' })).exported).toEqual(before.exported)

  await review()
  await shorter.click()
  await expect(sessions(15)).toHaveCount(3)
  await preview.getByRole('button', { name: 'Volver a 20 minutos', exact: true }).click()
  await expect(sessions(20)).toHaveCount(3)
  await preview.getByRole('button', { name: 'Activar próxima semana', exact: true }).click()
  await expect(preview).toBeHidden()
  await expect(page.getByRole('button', { name: monday(next), pressed: true })).toBeVisible()
  await checkProgress(next, 0)
  await page.reload()
  await checkProgress(next, 0)
  await page.getByText('Semanas anteriores', { exact: true }).click()
  const archived = page.locator('details > summary').filter({ hasText: monday(previous.monday) })
  await expect(archived).toBeVisible()
  await archived.click()
  await expect(archived.locator('..').locator('p').first()).toBeVisible()
  await expect(archived.locator('..').locator('p')).toHaveCount(7)
  await expect(archived.locator('..').locator('p').filter({ hasText: /· Parcial$/ })).toHaveCount(2)
  const { exported, view: current } = await admin({ type: 'export' })
  expect(current.snapshot!.active!.days.flatMap(day => day.workout ? [day.workout.minutes] : []))
    .toEqual([20, 20, 20])
  expect(exported).toMatchObject({
    snapshot: { active: { monday: next }, answers: { minutes: 20 } },
    weeks: [{ active: previous }],
  })

  await button('Registrar peso y medidas').click()
  await page.getByLabel('Peso (lb)').fill('160')
  await page.getByLabel('Cintura (cm)').fill('82')
  await button('Guardar registro').click()
  await expect(page.getByText('Registro guardado.', { exact: true })).toBeVisible()
  await button('Mi perfil').click()
  const modal = page.getByRole('dialog', { name: 'Mi perfil' })
  const unit = modal.getByLabel('Unidad de peso')
  await expect(unit).toHaveValue('lb')
  await unit.selectOption('kg')
  await expect(unit).toHaveValue('kg')
  await modal.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Peso y medidas' }).getByRole('img'))
    .toHaveAccessibleName(/Peso .*72.57 kg/)
  expect((await admin({ type: 'readJournal' })).journal?.records[0].weight)
    .toEqual({ value: 160, unit: 'lb' })
  const second = await browser.newContext({ baseURL, timezoneId: 'America/Santo_Domingo' })
  try {
    const phone = await second.newPage()
    await phone.goto('/')
    await phone.getByLabel('Cuenta simulada').selectOption('lab-julia')
    await phone.getByRole('button', { name: 'Entrar al laboratorio' }).click()
    await phone.getByRole('button', { name: 'Mis recordatorios' }).click()
    await expect(phone.getByText('11:40 PM – 7:00 AM')).toBeVisible()
    await expect(phone.getByLabel('Hora de desayuno · hora')).toHaveValue('8')
    await expect(phone.getByLabel('Hora de desayuno · minutos')).toHaveValue(changedReminders.preferences.mealTimes.Desayuno.slice(-2))
    await expect(phone.getByLabel('Hora de desayuno · AM o PM')).toHaveValue('AM')
    await expect(phone.getByRole('checkbox', { name: 'Entrenamiento', exact: true })).not.toBeChecked()
    const phoneReminders = phone.getByRole('dialog', { name: 'Mis recordatorios' })
    await phoneReminders.locator('summary').filter({ hasText: 'Horas de silencio' }).click()
    await selectTime(phoneReminders, 'Desde', '12', '00', 'AM')
    await selectTime(phoneReminders, 'Hasta', '12', '00', 'PM')
    await expect(phoneReminders.getByText('12:00 AM – 12:00 PM')).toBeVisible()
    await phone.getByRole('button', { name: 'Guardar avisos' }).click()
    await expect(phoneReminders).toBeHidden()
    expect((await admin({ type: 'readReminders' })).reminders).toEqual({
      revision: changedReminders.revision + 1,
      preferences: { ...changedReminders.preferences, quietHours: { start: '00:00', end: '12:00' } },
    })
    await phone.getByRole('button', { name: 'Progreso', exact: true }).click()
    const region = phone.getByRole('region', { name: 'Peso y medidas' })
    await expect(region.getByRole('img')).toHaveAccessibleName(/Peso .*72.57 kg/)
    await region.getByLabel('Medida de la gráfica').selectOption('waist')
    await expect(region.getByRole('img')).toHaveAccessibleName(/Cintura .*82 cm/)
    await region.getByText('Línea de tiempo', { exact: true }).click()
    const timeline = region.getByRole('list', { name: 'Historial de progreso' })
    await expect(timeline.getByRole('listitem')).toHaveCount(5)
    await expect(timeline.getByRole('listitem').filter({ hasText: 'Cierre anticipado' })).toHaveCount(2)
    await expect(timeline).toContainText('Plan aceptado')
    await expect(timeline).toContainText('Plan actual')
    await expect(timeline).toContainText('Peso 72.57 kg · Cintura 82 cm')
    await phone.getByRole('button', { name: 'Hablar con Sofía' }).click()
    const chat = phone.getByRole('dialog')
    const reply = chat.getByRole('status')
    await ask(chat, '¿Cómo va mi cintura?')
    await expect(reply).toContainText('82 cm')
    await expect(reply).not.toContainText(/peso|72[.,]57|160 lb/i)
    await ask(chat, '¿Cómo va mi peso?')
    await expect(reply).toContainText('72.57 kg')
    await expect(reply).not.toContainText(/cintura|82 cm/i)
    await ask(chat, 'Me duele la espalda. ¿Cómo va mi peso?')
    await expect(reply).toContainText('Tengo una molestia')
    await expect(reply).not.toContainText(/72[.,]57|82 cm/)
    await chat.getByRole('button', { name: 'Cerrar', exact: true }).click()
    const initialJournal = page.getByRole('region', { name: 'Peso y medidas' })
    await initialJournal.getByLabel('Medida de la gráfica').selectOption('waist')
    await expect(initialJournal.getByRole('img')).toHaveAccessibleName(/Cintura .*82 cm/)
    await initialJournal.getByText('Línea de tiempo', { exact: true }).click()
    const initialTimeline = initialJournal.getByRole('list', { name: 'Historial de progreso' })
    await expect(initialTimeline).toContainText('Cintura 82 cm')
    const history = region.getByText('Historial de peso y medidas (1)', { exact: true })
    await history.click()
    await region.getByRole('button', { name: 'Editar', exact: true }).click()
    await phone.getByLabel('Cintura (cm)').fill('83')
    await phone.getByRole('button', { name: 'Guardar registro', exact: true }).click()
    await expect(region.getByRole('img')).toHaveAccessibleName(/Cintura .*83 cm/)
    await page.bringToFront()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(initialJournal.getByRole('img')).toHaveAccessibleName(/Cintura .*83 cm/)
    await expect(initialTimeline).toContainText('Cintura 83 cm')
    await expect(initialTimeline).not.toContainText('Cintura 82 cm')
    await region.getByRole('button', { name: 'Eliminar', exact: true }).click()
    await phone.getByRole('button', { name: 'Confirmar eliminación', exact: true }).click()
    await expect(region.getByText('Registro eliminado.', { exact: true })).toBeVisible()
    await page.bringToFront()
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(initialJournal.getByText('Aún no tienes registros.', { exact: true })).toBeVisible()
    await expect(initialJournal.getByRole('img')).toHaveCount(0)
    await expect(initialTimeline).toContainText('Plan actual')
    await expect(initialTimeline).not.toContainText(/Cintura 8[23] cm/)
    await phone.getByRole('button', { name: 'Hablar con Sofía' }).click()
    // Tras recuperar el foco y la conexión, el primer equipo distingue medianoche de mediodía.
    await button('Inicio').click()
    await button('Mis recordatorios').click()
    await expect(reminders.getByText('12:00 AM – 12:00 PM')).toBeVisible()
    await reminders.locator('summary').filter({ hasText: 'Horas de silencio' }).click()
    await expect(reminders.getByLabel('Desde · AM o PM')).toHaveValue('AM')
    await expect(reminders.getByLabel('Hasta · AM o PM')).toHaveValue('PM')
    await reminders.getByRole('button', { name: 'Cerrar', exact: true }).click()
    expect(reminderWrites).toBe(1)

    // Una comida confirmada en el primer equipo se corrige en una instalación sin datos locales.
    await page.getByRole('button', { name: monday(next) }).click()
    await button('Alimentación').click()
    await button('Agregar comida').click()
    await button('Confirmar porciones').click()
    const editor = page.getByRole('dialog')
    await editor.getByLabel(/Kcal estimadas/).fill('250')
    await editor.getByLabel(/Revisé la porción/).check()
    await button('Revisar comida').click()
    await button('Confirmar comida').click()
    const diary = page.getByRole('region', { name: 'Diario de comidas' })
    await expect(diary).toContainText('250 kcal')
    await expect(diary.getByRole('button', { name: /^Desayuno · / })).toBeVisible()
    // El segundo equipo sigue con el chat abierto, sin recargar el diario del primero.
    await ask(chat, weeklyQuestion)
    await expect(reply).toContainText(/\b1 de 35 comidas registradas/)
    await expect(reply).not.toContainText(/\b(?:1 sesión parcial|[1-9]\d* parciales|2 min 0 s)\b/)
    await expect(reply).not.toContainText(/\b[1-9]\d* repetici(?:ón|ones)\b/)
    await expect(reply).not.toContainText(privateNote)
    const period = page.getByLabel('Período del menú')
    await period.selectOption('14')
    await expect(period).toHaveValue('14')
    await button('Compras').click()
    await editor.locator('summary').filter({ hasText: /^tomate/i }).click()
    await editor.getByLabel('Despensa de tomate (g)', { exact: true }).fill('15')
    await button('Guardar y recalcular').click()
    await expect(editor).toContainText('Compras guardadas')
    await button('Cerrar').click()
    await phone.reload()
    await phone.getByRole('button', { name: monday(next) }).click()
    const remoteButton = (name: string) => phone.getByRole('button', { name, exact: true })
    await remoteButton('Alimentación').click()
    await expect(remoteButton('Confirmar porciones')).toHaveCount(0)
    await expect(phone.getByLabel('Período del menú')).toHaveValue('14')
    await remoteButton('Compras').click()
    const tomato = chat.locator('summary').filter({ hasText: /^tomate/i })
    await tomato.click()
    await expect(chat.getByLabel('Despensa de tomate (g)', { exact: true })).toHaveValue('15')
    await chat.getByLabel('Comprado de tomate (g)', { exact: true }).fill('20')
    await remoteButton('Guardar y recalcular').click()
    await expect(chat).toContainText('Compras guardadas')
    await remoteButton('Cerrar').click()
    await page.bringToFront()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(period).toHaveValue('14')
    await button('Compras').click()
    await editor.locator('summary').filter({ hasText: /^tomate/i }).click()
    await expect(editor.getByLabel('Comprado de tomate (g)', { exact: true })).toHaveValue('20')
    await button('Cerrar').click()
    await diary.getByRole('button').click()
    await editor.getByLabel(/Kcal estimadas/).fill('280')
    await editor.getByLabel(/Revisé la porción/).check()
    await button('Revisar comida').click()
    await expect(button('Confirmar cambios')).toBeVisible()
    const copy = phone.getByRole('region', { name: 'Diario de comidas' })
    await expect(copy).toContainText('250 kcal')
    await copy.getByRole('button').click()
    await chat.getByLabel(/Kcal estimadas/).fill('275')
    await chat.getByLabel(/Revisé la porción/).check()
    await remoteButton('Revisar comida').click()
    await remoteButton('Confirmar cambios').click()
    await expect(copy).toContainText('275 kcal')
    const refreshedDiary = page.waitForResponse(response => response.url() === baseURL + '/account' &&
      response.request().method() === 'POST' && response.request().postDataJSON().type === 'readDiary' && response.ok())
    await page.bringToFront()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await refreshedDiary
    await expect(diary).toContainText('275 kcal')
    await expect(editor).toContainText('280')
    await button('Confirmar cambios').click()
    await expect(editor.getByRole('alert')).toContainText('El diario cambió en otro equipo')
    await expect(diary).toContainText('275 kcal')
    await editor.getByRole('button', { name: 'Cerrar', exact: true }).click()
    await diary.getByRole('button').click()
    await button('Eliminar comida').click()
    await button('Confirmar eliminación').click()
    await expect(diary).toHaveCount(0)
    expect((await admin({ type: 'readDiary' })).diary?.entries).toEqual([])
  } finally {
    await second.close()
  }
})
