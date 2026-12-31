import { spawn } from 'node:child_process'
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { devices, expect, test, type APIRequestContext, type Locator, type Page, type Route } from '@playwright/test'
import { selectTime } from '../time-field'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'
import { example } from '../domain/example'

const monday = '2026-12-14'
const thursday = '2026-12-17'
const sunday = '2026-12-20'
const nextMonday = '2026-12-21'
const zone = 'America/Santo_Domingo'
const privateNote = 'Valoración personal de la semana ficticia'
const firstBreakfast = 'Desayuno casero del norte'
const editedBreakfast = 'Desayuno del norte corregido'
const thursdayBreakfast = 'Desayuno casero del jueves'
const todayCalories = '¿Cuántas calorías registré hoy?'
const time = (date: string, hour = '08:00') => new Date(date + 'T' + hour + ':00-04:00')
const button = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true })
const activity = (page: Page) => page.getByRole('dialog', { name: 'Actividad familiar' })
const diary = (page: Page) => page.getByRole('region', { name: 'Diario de comidas', exact: true })

async function account(request: APIRequestContext, origin: string, name: string) {
  const login = await request.post(origin + '/session', { headers: { origin }, data: { sub: 'lab-' + name } })
  await expect(login).toBeOK()
  const headers = { origin, authorization: 'Bearer ' + (await login.json()).key }
  const post = (data: AccountCommand) => request.post(origin + '/account', { headers, data })
  async function send(data: AccountCommand): Promise<AccountResult> {
    const response = await post(data)
    await expect(response, data.type).toBeOK()
    return response.json()
  }
  return { send, post }
}

async function prepare(request: APIRequestContext, origin: string) {
  type Account = Awaited<ReturnType<typeof account>>
  const owner = await account(request, origin, 'alex')
  async function invitation(inviter: Account, name: string, role: 'admin' | 'member', householdId?: string) {
    const { invitationToken } = await inviter.send({
      type: 'invite', role, email: name + '@example.test', householdId,
    })
    return invitationToken!
  }
  async function invite(inviter: Account, name: string, role: 'admin' | 'member', householdId?: string) {
    const invited = await account(request, origin, name)
    await invited.send({ type: 'acceptInvite', token: await invitation(inviter, name, role, householdId), age: example.age })
    return invited
  }
  const mar = await invite(owner, 'mar', 'admin')
  const luis = await invite(owner, 'luis', 'admin')
  await mar.send({ type: 'createFamily', name: 'Ceibas', household: 'Norte' })
  const { view } = await mar.send({ type: 'addHousehold', name: 'Sur' })
  const householdId = (name: string) => view.family!.households.find(home => home.name === name)!.id
  const ana = await invite(mar, 'ana', 'member', householdId('Norte'))
  const eva = await account(request, origin, 'eva')
  const evaToken = await invitation(mar, 'eva', 'member', householdId('Sur'))
  await luis.send({ type: 'createFamily', name: 'Palmas', household: 'Centro' })
  for (const actor of [mar, ana, luis]) {
    const { view: before } = await actor.send({ type: 'view' })
    const { view: draft } = await actor.send({
      type: 'planner', revision: before.snapshot!.revision, timeZone: zone,
      action: { type: 'generate', answers: { ...example, minutes: 10, days: [0, 2, 6] } },
    })
    const { view: accepted } = await actor.send({
      type: 'planner', revision: draft.snapshot!.revision, action: { type: 'accept' },
    })
    expect(accepted.snapshot!.active!.monday).toBe(monday)
  }
  return { accounts: { mar, ana, eva, luis }, evaToken }
}

async function finishQuestionnaire(page: Page) {
  const form = page.getByRole('form', { name: 'Cuestionario inicial' })
  const next = button(form, 'Continuar')
  const later = button(form, 'Responder después')
  async function choose(role: 'radio' | 'checkbox', ...options: string[]) {
    for (const name of options) await form.getByRole(role, { name, exact: true }).check()
    await next.click()
  }

  await expect(form.getByRole('checkbox', { name: 'Abdomen', exact: true })).toBeVisible()
  for (let step = 0; step < 3; step++) await later.click()
  await choose('radio', 'Principiante')
  await later.click()
  await later.click()
  await choose('checkbox', 'Lunes', 'Miércoles', 'Domingo')
  await selectTime(form, 'Hora de entrenamiento', '7', '30', 'AM')
  await next.click()
  await choose('radio', '10 min')
  await choose('radio', 'Casa')
  await choose('checkbox', 'Sin equipo')
  await later.click()
  await choose('checkbox', 'Sin restricciones')
  await choose('radio', 'Variada')
  await choose('checkbox', 'Ninguna')
  await later.click()
  await choose('radio', 'Dame ánimo')
  await button(form, 'Ver mi plan').click()
  await expect(page.getByTestId('day')).toHaveCount(7)
  await expect(button(page, 'Inicio')).toHaveCount(0)
  await button(page, 'Aceptar mi plan').click()
  await expect(button(page, 'Inicio')).toBeVisible()
}

async function openKitchen(page: Page, portions: number) {
  await button(page, 'Alimentación').click()
  const confirm = button(page, 'Confirmar porciones')
  await expect(confirm.or(page.getByLabel('Período del menú')).first()).toBeVisible()
  if (await confirm.isVisible()) {
    await page.getByLabel('Porciones por persona').fill(String(portions))
    await confirm.click()
  }
  await expect(page.getByLabel('Período del menú')).toBeVisible()
  await button(page, 'Compras').click()
  await button(page, 'Compra conjunta').click()
  return page.getByRole('dialog', { name: 'Compras del hogar', exact: true })
}

async function shareDinner(kitchen: Locator, partner: string) {
  await kitchen.getByRole('checkbox', { name: partner, exact: true }).check()
  await kitchen.locator('summary').filter({ hasText: /^Turnos compartidos/ }).click()
  await kitchen.locator('label').filter({ hasText: /^Cena/ }).locator('select').selectOption('shared')
  await kitchen.getByRole('checkbox', { name: /Autorizo la compra conjunta/ }).check()
  await button(kitchen, 'Confirmar permiso').click()
  await expect(kitchen.getByText('Compras con ' + partner + '.', { exact: true })).toBeVisible()
}

async function offlineDiary(page: Page, work: () => Promise<void>) {
  await page.bringToFront()
  await page.context().setOffline(true)
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.getByText(/^Sin conexión. Puedes confirmar comidas nuevas/)).toBeVisible()
    await work()
  } finally {
    await page.context().setOffline(false)
  }
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
}

async function removeBreakfastOffline(page: Page, title: string) {
  await button(diary(page), 'Desayuno · ' + title).click()
  await button(page.getByRole('dialog'), 'Eliminar comida').click()
  const confirmation = page.getByRole('dialog', { name: 'Eliminar comida', exact: true })
  await expect(confirmation).toContainText('Puedes deshacer la eliminación antes del envío')
  await button(confirmation, 'Confirmar eliminación').click()
  await expect(diary(page)).toHaveCount(0)
  await expect(page.getByText('Eliminación pendiente · ' + title, { exact: true })).toBeVisible()
}

async function discardLocalCopy(page: Page, local: string, calories: number, mode: 'add' | 'edit' | 'remove') {
  const conflict = page.getByText('Revisar pendiente · ' + local, { exact: true })
  await conflict.click()
  const warning = mode === 'remove' ? /^La eliminación quedó en pausa/
    : mode === 'edit' ? /^Esta corrección quedó fuera del total/ : /^Esta copia local queda fuera del total/
  await expect(page.getByText(warning)).toBeVisible()
  await expect(diary(page)).toContainText(calories + ' kcal estimadas')
  await expect(diary(page)).not.toContainText(local)
  await page.getByText('Descartar copia pendiente', { exact: true }).click()
  await button(page, 'Confirmar descarte local').click()
  await expect(conflict).toHaveCount(0)
}

async function reviewBreakfast(page: Page, title: string, calories: number, previousTitle?: string) {
  await button(previousTitle ? diary(page) : page, previousTitle ? 'Desayuno · ' + previousTitle : 'Agregar comida').click()
  const editor = page.getByRole('dialog', { name: previousTitle ? 'Editar comida' : 'Agregar comida', exact: true })
  await editor.getByLabel('Plato', { exact: true }).fill(title)
  await editor.getByLabel(/Kcal estimadas/).fill(String(calories))
  await editor.getByLabel(/Revisé la porción/).check()
  await button(editor, 'Revisar comida').click()
  return page.getByRole('dialog', { name: 'Revisar comida', exact: true })
}

async function confirmBreakfast(page: Page, title: string, calories: number) {
  const review = await reviewBreakfast(page, title, calories)
  await button(review, 'Confirmar comida').click()
  await expect(button(diary(page), 'Desayuno · ' + title)).toBeVisible()
  await expect(diary(page)).toContainText(calories + ' kcal estimadas')
}

async function expectCoach(page: Page, text: string, expected: readonly string[], excluded: readonly string[] = []) {
  await button(page, 'Hablar con Sofía').click()
  const chat = page.getByRole('dialog')
  const question = chat.getByLabel('Pregunta sobre tu plan')
  await question.fill(text)
  await button(chat, 'Consultar').click()
  await expect(question).toHaveValue('')
  const reply = chat.getByRole('status')
  for (const phrase of expected) await expect(reply).toContainText(phrase)
  for (const phrase of excluded) await expect(reply).not.toContainText(phrase)
  await button(chat, 'Cerrar').click()
}

async function closeWorkout(page: Page, note: string, whileOffline?: () => Promise<void>) {
  const player = page.getByRole('dialog', { name: 'Entrenamiento guiado' })
  await page.bringToFront()
  await button(page, 'Entrenamiento').click()
  await button(page, 'Empezar entrenamiento').click()
  await expect(button(player, 'Pausar')).toBeVisible()
  if (whileOffline) await page.context().setOffline(true)
  try {
    await page.clock.fastForward(10 * 60_000 + 3_000)
    await player.getByRole('radio', { name: 'Adecuada' }).check()
    await player.getByLabel('¿Cómo te sentiste?').fill(note)
    await button(player, 'Guardar valoración').click()
    await button(player, 'Cerrar resumen').click()
    await whileOffline?.()
  } finally {
    if (whileOffline) await page.context().setOffline(false)
  }
}

test('E7 · semana familiar, compras por hogar y relevo del lunes sin perder el historial', async ({
  browser, browserName, request,
}) => {
  test.setTimeout(145_000)
  const port = browserName === 'webkit' ? 4204 : 4203
  const origin = 'http://127.0.0.1:' + port
  const dir = await mkdtemp(join(tmpdir(), 'homegym-e7-'))
  const clockFile = join(dir, 'clock')
  const serverTime = async (date: string, hour = '09:00') => {
    const pending = join(dir, 'clock-next')
    await writeFile(pending, String(time(date, hour).getTime()))
    // En Windows una lectura del reloj puede bloquear brevemente el reemplazo.
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(pending, clockFile)
        return
      } catch (error) {
        if (process.platform !== 'win32' || attempt === 9 ||
            !['EPERM', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
        await delay(15)
      }
    }
  }
  await serverTime(monday)
  const server = spawn(process.execPath, ['--import', 'tsx', 'tests/accounts-mobile/family-week-server.ts'], {
    env: { ...process.env, HG_LAB_PORT: String(port), HG_E7_CLOCK: clockFile },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const stopped = new Promise<void>((resolve) => server.once('close', () => resolve()))
  const ready = new Promise<void>((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error('El laboratorio E7 no inició a tiempo.')), 12_000)
    deadline.unref()
    server.once('error', reject)
    server.once('exit', code => reject(new Error('El laboratorio E7 salió antes de iniciar (' + code + ').')))
    let output = ''
    server.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString()
      if (output.includes('HomeGym · Laboratorio de cuentas · ' + origin)) {
        clearTimeout(deadline)
        resolve()
      }
    })
    server.stderr.resume()
  })
  const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = []
  try {
    await ready
    const { accounts, evaToken } = await prepare(request, origin)
    async function signIn(name: keyof typeof accounts | 'juan' | 'julia', date = monday, hour = '08:00', captureNarration = false, path = '/') {
      const context = await browser.newContext({
        ...devices[browserName === 'webkit' ? 'iPhone 14' : 'Pixel 7'], locale: 'es-DO', timezoneId: zone,
      })
      context.setDefaultTimeout(10_000)
      contexts.push(context)
      const page = await context.newPage()
      if (captureNarration) await page.addInitScript(() => {
        Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class {
          constructor(public text: string) {}
        } })
        Object.defineProperty(window, 'speechSynthesis', { value: {
          getVoices: () => [{ localService: true, lang: 'es-DO' }],
          speak: (message: SpeechSynthesisUtterance) => { document.body.dataset.speech = message.text },
          cancel: () => { delete document.body.dataset.speech },
        } })
      })
      await page.clock.install({ time: time(date, hour) })
      await page.goto(origin + path)
      await page.getByLabel('Cuenta simulada').selectOption('lab-' + name)
      await button(page, 'Entrar al laboratorio').click()
      return page
    }
    async function open(name: keyof typeof accounts, date = monday, hour = '08:00', captureNarration = false) {
      const page = await signIn(name, date, hour, captureNarration)
      await expect(button(page, 'Inicio')).toBeVisible()
      return page
    }
    const mar = await open('mar')
    const ana = await open('ana')
    const eva = await test.step('Eva acepta la invitación y retoma su cuestionario en otro navegador', async () => {
      const first = await signIn('eva', monday, '08:00', false, '/#invite=' + evaToken)
      await first.getByLabel('Edad en años cumplidos').fill(String(example.age))
      await button(first, 'Aceptar invitación').click()
      await first.getByRole('radio', { name: 'Femenino', exact: true }).check()
      await button(first, 'Continuar').click()
      await first.getByRole('radio', { name: 'Ganar fuerza', exact: true }).check()
      await button(first, 'Continuar').click()
      await expect(first.getByRole('checkbox', { name: 'Abdomen', exact: true })).toBeVisible()
      await first.context().close()

      const other = await signIn('eva')
      const { view } = await accounts.eva.send({ type: 'view' })
      expect(view.snapshot?.answers.goal).toBe('Ganar fuerza')
      expect(view.snapshot?.active).toBeUndefined()
      await finishQuestionnaire(other)
      const { view: accepted } = await accounts.eva.send({ type: 'view' })
      expect(accepted.snapshot?.active?.monday).toBe(monday)
      expect(accepted.snapshot?.active?.days.flatMap(day => day.workout ? [day.date] : [])).toEqual([monday, '2026-12-16', sunday])
      const member = accepted.family?.members.find(member => member.id === accepted.snapshot?.profile.id)
      expect(accepted.family?.households.find(home => home.id === member?.householdId)?.name).toBe('Sur')
      return other
    })
    const luis = await open('luis')
    const initialAna = (await accounts.ana.send({ type: 'view' })).view.snapshot
    const initialEva = (await accounts.eva.send({ type: 'view' })).view.snapshot
    const initialLuis = (await accounts.luis.send({ type: 'view' })).view.snapshot

    const northPantry = await test.step('Lunes: entrenamiento sin red, reacción y compras por hogar', async () => {
      await test.step('Dos reconexiones conservan un solo cierre cuando se pierde el acuse', async () => {
        const accountUrl = origin + '/account'
        const keys: string[] = []
        await mar.route(accountUrl, async route => {
          const request = route.request()
          if (request.method() === 'POST') {
            const command: AccountCommand = request.postDataJSON()
            if (command.type === 'recordWorkout') {
              keys.push(command.idempotencyKey)
              if (keys.length === 1) {
                const committed = await route.fetch()
                expect(committed.status()).toBe(200)
                await route.abort('failed')
                return
              }
            }
          }
          await route.continue()
        })
        const context = mar.context()
        try {
          const pending = mar.getByText('Sincronización de entrenamientos pendiente. Volveremos a intentarlo.', { exact: true })
          await closeWorkout(mar, privateNote, async () => {
            await expect(pending).toBeVisible()
            expect(keys).toHaveLength(0)
            expect((await accounts.mar.send({ type: 'workoutHistory' })).workouts).toEqual([])
          })
          await expect(pending).toBeVisible()
          await expect.poll(async () => (await accounts.mar.send({ type: 'workoutHistory' })).workouts?.length).toBe(1)
          const { workouts: committed } = await accounts.mar.send({ type: 'workoutHistory' })
          expect(committed).toMatchObject([{ scheduledDate: monday, complete: true }])
          expect(keys).toHaveLength(1)

          await context.setOffline(true)
          const acknowledged = mar.waitForResponse(response => response.url() === accountUrl &&
            response.request().method() === 'POST' && response.request().postDataJSON().type === 'recordWorkout')
          await context.setOffline(false)
          expect((await acknowledged).status()).toBe(200)
          await expect(pending).toHaveCount(0)
          expect(keys).toEqual([keys[0], keys[0]])
          expect((await accounts.mar.send({ type: 'workoutHistory' })).workouts).toEqual(committed)
        } finally {
          await context.setOffline(false)
          await mar.unroute(accountUrl)
        }
      })

      await button(eva, 'Familia').click()
      await button(eva, 'Ver actividad familiar').click()
      const marRow = activity(eva).getByRole('region', { name: 'Mar', exact: true })
      await expect(marRow.getByText('1 sesión · 10 min')).toBeVisible()
      await marRow.getByText(/10 min · Reacciones \(0\)$/).click()
      const reaction = eva.waitForRequest(req => req.url() === origin + '/account' &&
        req.method() === 'POST' && req.postDataJSON().type === 'support')
      await button(marRow, 'Aplausos').click()
      await expect(marRow.getByText('Eva · Aplausos')).toBeVisible()
      await expect(activity(eva)).not.toContainText(privateNote)
      const { targetId } = (await reaction).postDataJSON()
      expect((await accounts.luis.post({ type: 'support', targetId, support: '👏' })).status()).toBe(403)
      await button(activity(eva), 'Cerrar').click()

      await button(luis, 'Familia').click()
      await button(luis, 'Ver actividad familiar').click()
      await expect(activity(luis).getByRole('region')).toHaveCount(1)
      await expect(activity(luis).getByRole('region', { name: 'Luis', exact: true })).toBeVisible()
      await expect(activity(luis)).not.toContainText(/Mar|Eva|Aplausos/)
      await button(activity(luis), 'Cerrar').click()

      const northMar = await openKitchen(mar, 1)
      const northAna = await openKitchen(ana, 1.5)
      await expect(northMar.getByRole('checkbox', { name: /Eva|Luis/ })).toHaveCount(0)
      await shareDinner(northMar, 'Ana')
      await expect(northMar.getByText(/La lista aparecerá cuando todos confirmen/)).toBeVisible()
      await expect(northMar.getByRole('region', { name: 'Lista conjunta' })).toHaveCount(0)
      await shareDinner(northAna, 'Mar')
      await button(northMar, 'Actualizar lista').click()
      for (const kitchen of [northMar, northAna]) {
        const list = kitchen.getByRole('region', { name: 'Lista conjunta' })
        await list.getByText(/Preparaciones de tus turnos/).click()
        await expect(list).toContainText(/2[.,]5 porciones/)
        await expect(list).toContainText('En común')
      }
      const { kitchen: north } = await accounts.mar.send({ type: 'kitchen' })
      for (const isolated of [initialEva, initialLuis]) {
        const result = await accounts.mar.post({
          type: 'shareKitchen', revision: north!.revision,
          share: { ...north!.share!, profileIds: [...north!.share!.profileIds, isolated!.profile.id] },
        })
        expect(result.status()).toBe(403)
      }
      for (const [page, household] of [[eva, 'Sur'], [luis, 'Centro']] as const) {
        const ownKitchen = await openKitchen(page, 1)
        await expect(ownKitchen.getByText(household, { exact: true })).toBeVisible()
        await expect(ownKitchen).toContainText('Para comprar juntos necesitas otra persona en este hogar.')
        await expect(ownKitchen.getByRole('region', { name: 'Lista conjunta' })).toHaveCount(0)
      }
      await button(northMar, 'Cerrar').click()

      const stocked = north!.combined!.shopping.general.find(row => row.unit === 'g' && row.toBuy > 25)!
      const pantry = [{ ingredient: stocked.ingredient, unit: stocked.unit, quantity: 25 }]
      await button(mar, 'Compras').click()
      const shop = mar.getByRole('dialog', { name: 'Compras', exact: true })
      const amounts = shop.getByRole('group', { name: 'Cantidades por ingrediente' })
      await amounts.locator('summary').filter({ has: mar.getByText(stocked.ingredient, { exact: true }) }).click()
      await shop.getByLabel(`Despensa de ${stocked.ingredient} (g)`, { exact: true }).fill('25')
      await button(shop, 'Guardar y recalcular').click()
      await expect(shop.getByRole('status')).toHaveText('Compras guardadas y lista recalculada.')
      await button(shop, 'Cerrar').click()
      const { kitchen: discounted } = await accounts.mar.send({ type: 'kitchen', pantry })
      expect(discounted?.combined?.shopping.general.find(row => row.ingredient === stocked.ingredient))
        .toMatchObject({ quantity: stocked.quantity, covered: 25, toBuy: stocked.toBuy - 25 })
      for (const actor of [accounts.ana, accounts.eva, accounts.luis]) {
        expect((await actor.send({ type: 'readFood' })).food?.stock.pantry ?? []).toEqual([])
      }
      return pantry
    })

    const mondayEntry = await test.step('Lunes: confirmar y corregir una comida visible solo para Mar', async () => {
      await confirmBreakfast(mar, firstBreakfast, 250)
      const originalDiary = (await accounts.mar.send({ type: 'readDiary' })).diary!
      const original = originalDiary.entries[0]
      expect(original).toMatchObject({ date: monday, title: firstBreakfast, estimatedKcal: 250 })
      const endpoint = origin + '/account'
      const pauseDiary = (route: Route) => ['readDiary', 'readFood'].includes(route.request().postDataJSON()?.type)
        ? route.abort('internetdisconnected') : route.continue()
      await mar.route(endpoint, pauseDiary)
      let review: Locator
      try {
        await mar.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(mar.getByText('Sin conexión. Puedes confirmar comidas nuevas, corregirlas o eliminarlas. Los cambios se sincronizarán cuando vuelva la red.')).toBeVisible()
        review = await reviewBreakfast(mar, editedBreakfast, 275, firstBreakfast)
        await expect(button(review, 'Confirmar cambios')).toBeEnabled()
        expect((await accounts.mar.send({ type: 'readDiary' })).diary?.entries).toEqual([original])
      } finally {
        await mar.unroute(endpoint, pauseDiary)
      }
      await mar.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(review.getByText('Vuelve a editar y revisa la comida antes de confirmar.')).toBeVisible()
      await expect(button(review, 'Confirmar cambios')).toBeDisabled()
      await button(review, 'Volver a editar').click()
      const editor = mar.getByRole('dialog', { name: 'Editar comida', exact: true })
      await expect(editor.getByLabel('Plato', { exact: true })).toHaveValue(editedBreakfast)
      await expect(editor.getByLabel(/Kcal estimadas/)).toHaveValue('275')
      await button(editor, 'Revisar comida').click()
      let writes = 0
      const loseReceipt = async (route: Route) => {
        if (route.request().postDataJSON()?.type !== 'saveMeal') return route.continue()
        writes++
        const saved = await route.fetch({ maxRetries: 0 })
        expect(saved.status()).toBe(200)
        await route.abort('internetdisconnected')
      }
      await mar.route(endpoint, loseReceipt)
      try {
        await button(review, 'Confirmar cambios').click()
        await expect(review).toHaveCount(0)
        await expect(button(diary(mar), 'Desayuno · ' + editedBreakfast)).toBeVisible()
      } finally {
        await mar.unroute(endpoint, loseReceipt)
      }
      expect(writes).toBe(1)
      await expect(diary(mar).getByRole('button')).toHaveCount(1)
      await expect(diary(mar)).not.toContainText('250 kcal')
      const edited = { id: original.id, date: monday, title: editedBreakfast, estimatedKcal: 275 }
      expect((await accounts.mar.send({ type: 'readDiary' })).diary).toMatchObject({
        revision: originalDiary.revision + 1, entries: [edited],
      })
      await expectCoach(mar, todayCalories, [editedBreakfast, '275 kcal'], [firstBreakfast, '250 kcal'])

      for (const [page, actor] of [[ana, accounts.ana], [eva, accounts.eva]] as const) {
        await button(page.getByRole('dialog', { name: 'Compras del hogar' }), 'Cerrar').click()
        await expect(page.getByLabel('Período del menú')).toBeVisible()
        await expect(diary(page)).toHaveCount(0)
        await expectCoach(page, todayCalories, ['Sin comidas confirmadas'], [editedBreakfast, '275 kcal'])
        expect((await actor.send({ type: 'readDiary' })).diary?.entries).toEqual([])
        expect((await actor.send({ type: 'export' })).exported).not.toHaveProperty('diary')
      }
      return edited
    })

    await test.step('Lunes: dos dispositivos de Ana registran el mismo desayuno con datos distintos', async () => {
      const local = 'Desayuno pendiente de Ana'
      const other = 'Desayuno revisado en el otro dispositivo'
      await offlineDiary(ana, async () => {
        const review = await reviewBreakfast(ana, local, 210)
        await button(review, 'Confirmar comida').click()
        await expect(diary(ana)).toContainText(local + ' · Pendiente')
        const second = await open('ana')
        await button(second, 'Alimentación').click()
        await confirmBreakfast(second, other, 230)
        await second.context().close()
      })
      await discardLocalCopy(ana, local, 230, 'add')
      await expect(button(diary(ana), 'Desayuno · ' + other)).toBeVisible()
      expect((await accounts.ana.send({ type: 'readDiary' })).diary).toMatchObject({
        revision: 1, entries: [{ title: other, estimatedKcal: 230 }],
      })
      await mar.bringToFront()
    })

    await test.step('Lunes: corregir sin conexión un desayuno sincronizado y conservar su identificador', async () => {
      const before = (await accounts.ana.send({ type: 'readDiary' })).diary!
      const [saved] = before.entries
      const corrected = 'Desayuno de Ana con la porción corregida'
      await offlineDiary(ana, async () => {
        await button(diary(ana), 'Desayuno · ' + saved.title).click()
        const editor = ana.getByRole('dialog', { name: 'Editar comida', exact: true })
        await expect(button(editor, 'Eliminar comida')).toBeEnabled()
        await editor.getByLabel('Plato', { exact: true }).fill(corrected)
        await editor.getByLabel(/Kcal estimadas/).fill('245')
        await editor.getByLabel(/Revisé la porción/).check()
        await button(editor, 'Revisar comida').click()
        await button(ana.getByRole('dialog'), 'Confirmar cambios').click()
        await expect(diary(ana)).toContainText(corrected + ' · Pendiente')
        await expect(diary(ana)).toContainText('245 kcal estimadas')
        await expect(diary(ana).getByRole('button')).toHaveCount(1)
        expect((await accounts.ana.send({ type: 'readDiary' })).diary).toEqual(before)
      })
      await expect(button(diary(ana), 'Desayuno · ' + corrected)).toBeVisible()
      await expect(diary(ana)).not.toContainText('Pendiente')
      expect((await accounts.ana.send({ type: 'readDiary' })).diary).toMatchObject({
        revision: before.revision + 1, entries: [{ id: saved.id, title: corrected, estimatedKcal: 245 }],
      })
      await mar.bringToFront()
    })

    await test.step('Lunes: una corrección sin red respeta la edición que ya guardó otro dispositivo', async () => {
      const before = (await accounts.ana.send({ type: 'readDiary' })).diary!
      const [saved] = before.entries
      const local = 'Porción revisada sin conexión'
      const other = 'Porción corregida en el otro dispositivo'
      await offlineDiary(ana, async () => {
        const edit = await reviewBreakfast(ana, local, 255, saved.title)
        await button(edit, 'Confirmar cambios').click()
        await expect(diary(ana)).toContainText(local + ' · Pendiente')
        const second = await open('ana')
        await button(second, 'Alimentación').click()
        const remote = await reviewBreakfast(second, other, 265, saved.title)
        await button(remote, 'Confirmar cambios').click()
        await expect(button(diary(second), 'Desayuno · ' + other)).toBeVisible()
        await second.context().close()
      })
      await discardLocalCopy(ana, local, 265, 'edit')
      expect((await accounts.ana.send({ type: 'readDiary' })).diary).toMatchObject({
        revision: before.revision + 1, entries: [{ id: saved.id, title: other, estimatedKcal: 265 }],
      })
      await mar.bringToFront()
    })

    await test.step('Lunes: deshacer una eliminación sin red y proteger el desayuno corregido en otro equipo', async () => {
      const before = (await accounts.ana.send({ type: 'readDiary' })).diary!
      const [saved] = before.entries
      const newer = 'Desayuno revisado en la segunda sesión'
      await offlineDiary(ana, async () => {
        await removeBreakfastOffline(ana, saved.title)
        await ana.getByText('Eliminación pendiente · ' + saved.title, { exact: true }).click()
        await button(ana, 'Deshacer eliminación').click()
        await expect(button(diary(ana), 'Desayuno · ' + saved.title)).toBeVisible()
        await expect(diary(ana)).toContainText('265 kcal estimadas')
        await removeBreakfastOffline(ana, saved.title)
        expect((await accounts.ana.send({ type: 'readDiary' })).diary).toEqual(before)
        const second = await open('ana')
        await button(second, 'Alimentación').click()
        const edit = await reviewBreakfast(second, newer, 285, saved.title)
        await button(edit, 'Confirmar cambios').click()
        await expect(button(diary(second), 'Desayuno · ' + newer)).toBeVisible()
        await second.context().close()
      })
      await discardLocalCopy(ana, saved.title, 285, 'remove')
      expect((await accounts.ana.send({ type: 'readDiary' })).diary).toMatchObject({
        revision: before.revision + 1, entries: [{ id: saved.id, title: newer, estimatedKcal: 285 }],
      })
    })

    await test.step('Lunes: enviar una sola eliminación al volver la red aunque se pierda el acuse', async () => {
      const before = (await accounts.ana.send({ type: 'readDiary' })).diary!
      const endpoint = origin + '/account'
      let writes = 0
      const loseRemoval = async (route: Route) => {
        const cmd = route.request().postDataJSON()
        if (cmd.type !== 'removeMeal') return route.continue()
        writes++
        expect(cmd.mealId).toBe(before.entries[0].id)
        expect(cmd.foodScope.monday).toBe(monday)
        const removed = await route.fetch({ maxRetries: 0 })
        expect(removed.status()).toBe(200)
        await route.abort('internetdisconnected')
      }
      await ana.route(endpoint, loseRemoval)
      try {
        await offlineDiary(ana, async () => {
          await removeBreakfastOffline(ana, before.entries[0].title)
          expect(writes).toBe(0)
        })
        await expect(ana.getByText(/^Eliminación pendiente/)).toHaveCount(0)
        await expect(ana.getByLabel('Período del menú')).toBeVisible()
        await expect(diary(ana)).toHaveCount(0)
        expect((await accounts.ana.send({ type: 'readDiary' })).diary).toMatchObject({
          revision: before.revision + 1, entries: [],
        })
        expect(writes).toBe(1)
      } finally {
        await ana.unroute(endpoint, loseRemoval)
      }
      await mar.bringToFront()
    })

    await test.step('Lunes: la sesión vence al volver de una suspensión y solo la titular recupera su pendiente', async () => {
      const endpoint = origin + '/account'
      const local = 'Desayuno pendiente al suspender'
      const before = (await accounts.ana.send({ type: 'readDiary' })).diary!
      const other = (await accounts.luis.send({ type: 'readDiary' })).diary!
      const selector = ana.getByLabel('Cuenta simulada')
      const enter = async (name: 'ana' | 'luis') => {
        await selector.selectOption('lab-' + name)
        await button(ana, 'Entrar al laboratorio').click()
        await button(ana, 'Alimentación').click()
        await expect(ana.getByLabel('Período del menú')).toBeVisible()
      }
      let attempts = 0
      const expire = async (route: Route) => {
        if (route.request().postDataJSON()?.type !== 'saveMeal') return route.continue()
        attempts++
        if (attempts === 1) return route.fulfill({ status: 401, json: { error: 'Sesión vencida' } })
        await route.continue()
      }
      await ana.route(endpoint, expire)
      try {
        await offlineDiary(ana, async () => {
          const review = await reviewBreakfast(ana, local, 215)
          await button(review, 'Confirmar comida').click()
          await expect(diary(ana)).toContainText(local + ' · Pendiente')
          await ana.evaluate(() => {
            Object.defineProperty(document, 'hidden', { configurable: true, value: true })
            document.dispatchEvent(new Event('visibilitychange'))
            window.dispatchEvent(new Event('pagehide'))
          })
        })
        expect((await accounts.ana.send({ type: 'readDiary' })).diary).toEqual(before)
        expect(attempts).toBe(0)
        await ana.evaluate(() => {
          Reflect.deleteProperty(document, 'hidden')
          window.dispatchEvent(new Event('pageshow'))
          document.dispatchEvent(new Event('visibilitychange'))
        })
        await expect(selector).toBeVisible()
        await expect(ana.getByText(local, { exact: false })).toHaveCount(0)
        expect(attempts).toBe(1)
        await enter('luis')
        await expect(ana.getByText(local, { exact: false })).toHaveCount(0)
        await expect(ana.getByText(/Pendientes de sincronizar en este dispositivo/)).toHaveCount(0)
        expect((await accounts.luis.send({ type: 'readDiary' })).diary).toEqual(other)
        expect(attempts).toBe(1)
        await button(ana, 'Mi perfil').click()
        await button(ana.getByRole('dialog', { name: 'Mi perfil' }), 'Cerrar sesión').click()
        await enter('ana')
        await expect(button(diary(ana), 'Desayuno · ' + local)).toBeVisible()
        await expect(diary(ana).getByRole('button')).toHaveCount(1)
        expect((await accounts.ana.send({ type: 'readDiary' })).diary).toMatchObject({
          revision: before.revision + 1, entries: [{ title: local, estimatedKcal: 215 }],
        })
        expect(attempts).toBe(2)
      } finally {
        await ana.unroute(endpoint, expire)
      }
      await mar.bringToFront()
    })

    await test.step('Jueves: recuperar la rutina perdida sin cambiar menús ni sumar sesiones', async () => {
      await serverTime(thursday, '06:00')
      await mar.clock.setSystemTime(time(thursday, '06:00'))
      await button(mar, 'Inicio').click()
      await mar.locator('.calendar').getByRole('button', { name: /^miércoles\D+16\b/i }).click()
      await button(mar, 'Entrenamiento').click()
      await button(mar, 'Recuperar sesión').click()
      const recovery = mar.getByRole('dialog', { name: 'Recuperar sesión', exact: true })
      await expect(recovery).toContainText(/jueves\D+17\b.*7:30 AM/i)
      const before = (await accounts.mar.send({ type: 'view' })).view.snapshot!.active!
      const recovered = mar.waitForResponse(res => res.url() === origin + '/account' &&
        res.request().method() === 'POST' && res.request().postDataJSON().type === 'reschedule')
      await button(recovery, 'Confirmar cambio').click()
      expect((await recovered).status()).toBe(200)
      const after = (await accounts.mar.send({ type: 'view' })).view.snapshot!.active!
      expect(after.days.map(day => day.meals)).toEqual(before.days.map(day => day.meals))
      expect(after.days.flatMap(day => day.workout ? [day.date] : [])).toEqual([monday, thursday, sunday])
      await serverTime(thursday)
      await mar.clock.setSystemTime(time(thursday))
      await closeWorkout(mar, 'Rutina recuperada')
    })

    const thursdayEntry = await test.step('Jueves: otra comida confirmada completa el total privado de la semana', async () => {
      await button(mar, 'Alimentación').click()
      await expect(mar.locator('.calendar').getByRole('button', { name: /^jueves\D+17\b/i, pressed: true })).toBeVisible()
      let attempts = 0
      const countAdds = (route: Route) => {
        if (route.request().postDataJSON()?.type === 'saveMeal') attempts++
        return route.continue()
      }
      const url = origin + '/account'
      await mar.route(url, countAdds)
      try {
        await mar.context().setOffline(true)
        const wrong = await reviewBreakfast(mar, 'Registro que se retirará', 150)
        await button(wrong, 'Confirmar comida').click()
        await button(diary(mar), 'Desayuno · Registro que se retirará · Pendiente').click()
        await button(mar.getByRole('dialog'), 'Eliminar comida').click()
        await button(mar.getByRole('dialog'), 'Confirmar eliminación').click()
        await expect(diary(mar)).toHaveCount(0)
        await expect(mar.getByText(/Pendientes de sincronizar en este dispositivo/)).toHaveCount(0)
        const review = await reviewBreakfast(mar, 'Desayuno sin corregir', 300)
        await button(review, 'Confirmar comida').click()
        const changed = await reviewBreakfast(mar, thursdayBreakfast, 310, 'Desayuno sin corregir · Pendiente')
        await button(changed, 'Confirmar cambios').click()
        await expect(diary(mar)).toContainText('310 kcal estimadas')
        await expect(diary(mar)).toContainText(thursdayBreakfast + ' · Pendiente')
        await expect(mar.getByText('Pendientes de sincronizar en este dispositivo · 1')).toBeVisible()
        expect((await accounts.mar.send({ type: 'readDiary' })).diary!.entries).toHaveLength(1)
        expect(attempts).toBe(0)
        await mar.context().setOffline(false)
        await mar.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect(button(diary(mar), 'Desayuno · ' + thursdayBreakfast)).toBeVisible()
        await expect(diary(mar)).not.toContainText('Pendiente')
        expect(attempts).toBe(1)
      } finally {
        await mar.context().setOffline(false)
        await mar.unroute(url, countAdds)
      }
      const saved = (await accounts.mar.send({ type: 'readDiary' })).diary!.entries.find(entry => entry.date === thursday)!
      const entry = { id: saved.id, date: thursday, title: thursdayBreakfast, estimatedKcal: 310 }
      expect(saved).toMatchObject(entry)
      await expectCoach(mar, '¿Cuántas kcal he registrado esta semana?',
        [editedBreakfast, thursdayBreakfast, '2 comidas confirmadas', '585 kcal'], [firstBreakfast, '560 kcal'])
      return entry
    })

    await test.step('Domingo: cerrar la semana y revisar el lunes sin activar', async () => {
      await serverTime(sunday, '17:50')
      await mar.clock.setSystemTime(time(sunday, '17:00'))
      const review = await open('mar', sunday, '17:00', true)
      const speech = review.locator('body')
      await button(review, 'Progreso').click()
      async function checkNarration(completed: number) {
        const sessions = completed + ' de 3 sesiones completadas'
        const meals = '2 de 35 comidas registradas'
        await expect(review.getByText(sessions, { exact: true })).toBeVisible()
        await expect(review.getByText(meals, { exact: true })).toBeVisible()
        await button(review, 'Escuchar resumen').click()
        await expect(speech).toHaveAttribute('data-speech', new RegExp(sessions + '.*' + meals))
        await expect(speech).not.toHaveAttribute('data-speech', /Valoración personal|Último entrenamiento|585 kcal/)
      }
      await checkNarration(2)
      await button(review, 'Detener lectura').click()
      await expect(speech).not.toHaveAttribute('data-speech')
      await button(mar, 'Inicio').click()
      await mar.locator('.calendar').getByRole('button', { name: /^domingo\D+20\b/i }).click()
      await closeWorkout(mar, 'Último entrenamiento de la semana')
      await expect.poll(async () => (await accounts.mar.send({ type: 'workoutHistory' })).workouts?.length).toBe(3)
      const endpoint = origin + '/account'
      const loseView = (route: Route) => route.request().postDataJSON()?.type === 'view'
        ? route.abort('failed') : route.continue()
      await review.route(endpoint, loseView)
      try {
        await review.bringToFront()
        await review.evaluate(() => window.dispatchEvent(new Event('focus')))
        await checkNarration(3)
      } finally {
        await review.unroute(endpoint, loseView)
      }
      await button(review, 'Inicio').click()
      await expect(speech).not.toHaveAttribute('data-speech')
      await review.context().close()
      await mar.bringToFront()
      await button(mar, 'Progreso').click()
      await expect(mar.getByText('3 de 3 sesiones completadas', { exact: true })).toBeVisible()
      await button(mar, 'Preparar próxima semana').click()
      const preview = mar.getByRole('dialog', { name: 'Próxima semana', exact: true })
      await expect(preview.getByRole('heading', { name: /lunes\D+21\b/i })).toBeVisible()
      await expect(preview.locator('details > p')).toHaveCount(35)
      await preview.getByText('Compras previstas', { exact: true }).click()
      await expect(preview.getByRole('region', { name: 'Compras previstas', exact: true }).locator('.row').first())
        .toContainText(/\d+(?:[.,]\d+)* (?:g|ml|unidades?)\b/)
      await button(preview, 'Cerrar').click()
      const { food: beforeShopping } = await accounts.mar.send({ type: 'readFood' })
      await button(mar, 'Alimentación').click()
      await button(mar, 'Ver próxima semana').click()
      await expect(preview.getByText(/^lunes\D+21/i)).toBeVisible()
      await preview.getByText('Compras previstas', { exact: true }).click()
      await expect(preview.getByRole('region', { name: 'Compras previstas', exact: true }).locator('.row').first())
        .toContainText(/\d+(?:[.,]\d+)* (?:g|ml|unidades?)\b/)
      await button(preview, 'Cerrar').click()
      expect((await accounts.mar.send({ type: 'readFood' })).food).toEqual(beforeShopping)
      expect((await accounts.mar.send({ type: 'view' })).view.snapshot!.active!.monday).toBe(monday)
      expect((await accounts.mar.send({ type: 'kitchen' })).kitchen?.combined).toBeDefined()
      await button(mar, 'Progreso').click()
    })

    await test.step('Lunes siguiente: semana nueva, historial propio y cuentas intactas', async () => {
      await serverTime(nextMonday)
      await mar.clock.setSystemTime(time(nextMonday))
      await button(mar, 'Preparar próxima semana').click()
      await button(mar, 'Activar próxima semana').click()
      await expect(mar.locator('.calendar').getByRole('button', { name: /^lunes\D+21\b/i, pressed: true })).toBeVisible()
      const fresh = await open('mar', nextMonday)
      await button(fresh, 'Progreso').click()
      await expect(fresh.getByText('0 de 3 sesiones completadas', { exact: true })).toBeVisible()
      await expectCoach(fresh, '¿Cómo voy esta semana?', ['0 de 35 comidas registradas'],
        [editedBreakfast, thursdayBreakfast, '585 kcal'])
      await fresh.getByText('Semanas anteriores', { exact: true }).click()
      await expect(fresh.locator('details > summary').filter({ hasText: /lunes\D+14\b/i })).toBeVisible()

      const history = await accounts.mar.send({ type: 'weekHistory' })
      expect(history.weeks).toEqual([expect.objectContaining({ monday })])
      expect((await accounts.mar.send({ type: 'export' })).exported).toMatchObject({
        snapshot: { active: { monday: nextMonday } },
        diary: { entries: [mondayEntry, thursdayEntry] },
      })
      const { workouts } = await accounts.mar.send({ type: 'workoutHistory' })
      expect(workouts!.map(row => row.scheduledDate).sort()).toEqual([monday, thursday, sunday])
      expect(workouts!.every(row => row.complete)).toBe(true)
      expect(new Set(workouts!.map(row => row.workoutId)).size).toBe(3)
      expect((await accounts.mar.send({ type: 'kitchen' })).kitchen?.share).toBeNull()
      expect((await accounts.ana.send({ type: 'kitchen' })).kitchen?.share).toBeNull()
      for (const [actor, previous] of [[accounts.ana, initialAna], [accounts.eva, initialEva], [accounts.luis, initialLuis]] as const) {
        expect((await actor.send({ type: 'view' })).view.snapshot).toEqual(previous)
        expect((await actor.send({ type: 'workoutHistory' })).workouts).toEqual([])
      }

      await test.step('El cierre del domingo acredita las medallas sin sumar sesiones a la semana nueva', async () => {
        await eva.clock.setSystemTime(time(nextMonday))
        await button(eva, 'Familia').click()
        await button(eva, 'Ver actividad familiar').click()
        const board = activity(eva)
        const winner = board.getByRole('region', { name: 'Mar', exact: true })
        await expect(winner.getByText('Sin sesiones esta semana.', { exact: true })).toBeVisible()
        for (const title of ['Mayor actividad', 'Constancia', 'Metas cumplidas']) {
          await expect(winner.getByText(new RegExp(`^Medalla · ${title} · domingo\\D+20\\b`, 'i'))).toBeVisible()
        }
        await expect(board.getByText(/^Medalla ·/)).toHaveCount(3)
        await expect(board).not.toContainText(/Valoración personal|Último entrenamiento|585 kcal/)
        await winner.getByText(/^Medalla · Mayor actividad ·/).click()
        const reaction = eva.waitForRequest(req => req.url() === origin + '/account' &&
          req.method() === 'POST' && req.postDataJSON().type === 'support')
        await button(winner, 'Aplausos').click()
        await expect(winner.getByText('Eva · Aplausos', { exact: true })).toBeVisible()
        const { targetId } = (await reaction).postDataJSON()

        const outside = (await accounts.luis.send({ type: 'familyBoard' })).board!
        expect(outside.members.flatMap(member => member.medals)).toEqual([])
        expect((await accounts.luis.post({ type: 'support', targetId, support: '👏' })).status()).toBe(403)
        await button(board, 'Cerrar').click()

        await button(fresh, 'Familia').click()
        await button(fresh, 'Ver actividad familiar').click()
        const ownMedal = activity(fresh).getByRole('region', { name: 'Mar', exact: true })
        await ownMedal.getByText(/^Medalla · Mayor actividad · domingo\D+20\b.*Reacciones \(1\)$/i).click()
        await expect(ownMedal.getByText('Eva · Aplausos', { exact: true })).toBeVisible()
        await button(activity(fresh), 'Cerrar').click()
      })
    })

    await test.step('Lunes siguiente: conservar la despensa y pedir dos permisos nuevos en Norte', async () => {
      const { food } = await accounts.mar.send({ type: 'readFood' })
      expect(food).toMatchObject({ monday: nextMonday, stock: { pantry: northPantry } })
      const nextAna = await open('ana', nextMonday)
      await test.step('Una corrección sin red del lunes anterior se revisa antes de elegir las nuevas porciones', async () => {
        const before = (await accounts.ana.send({ type: 'readDiary' })).diary!
        const title = 'Desayuno de la semana anterior corregido sin red'
        const mondaySelected = (page: Page) =>
          page.locator('.calendar').getByRole('button', { name: /^lunes\D+21\b/i, pressed: true })
        await ana.bringToFront()
        await button(ana, 'Alimentación').click()
        await offlineDiary(ana, async () => {
          const review = await reviewBreakfast(ana, title, 240, before.entries[0].title)
          await button(review, 'Confirmar cambios').click()
          await expect(diary(ana)).toContainText(title + ' · Pendiente')
          await nextAna.bringToFront()
          await button(nextAna, 'Progreso').click()
          await button(nextAna, 'Preparar próxima semana').click()
          await button(nextAna, 'Activar próxima semana').click()
          await expect(mondaySelected(nextAna)).toBeVisible()
          await ana.clock.setSystemTime(time(nextMonday))
        })

        await expect(mondaySelected(ana)).toBeVisible()
        await button(ana, 'Alimentación').click()
        await expect(ana.getByRole('heading', { name: 'Confirma tus porciones' })).toBeVisible()
        const conflict = ana.getByText('Revisar pendiente · ' + title, { exact: true })
        await conflict.click()
        await expect(ana.getByText(/^Esta corrección corresponde a un menú anterior/)).toBeVisible()
        await expect(ana.getByText(/240 kcal estimadas/)).toBeVisible()
        await expect(diary(ana)).toHaveCount(0)
        await ana.getByText('Descartar copia pendiente', { exact: true }).click()
        await button(ana, 'Confirmar descarte local').click()
        await expect(conflict).toHaveCount(0)
        await expect(ana.getByLabel('Porciones por persona')).toBeVisible()
        expect((await accounts.ana.send({ type: 'readDiary' })).diary).toEqual(before)
        expect((await accounts.ana.send({ type: 'weekHistory' })).weeks).toEqual([expect.objectContaining({ monday })])
        await mar.bringToFront()
      })

      const northMar = await openKitchen(mar, 1)
      const northAna = await openKitchen(nextAna, 1.5)
      const joint = (panel: Locator) => panel.getByRole('region', { name: 'Lista conjunta' })
      await expect(joint(northMar)).toHaveCount(0)
      await expect(joint(northAna)).toHaveCount(0)
      await shareDinner(northMar, 'Ana')
      await expect(northMar.getByText(/La lista aparecerá cuando todos confirmen/)).toBeVisible()
      await expect(joint(northMar)).toHaveCount(0)
      await shareDinner(northAna, 'Mar')
      await button(northMar, 'Actualizar lista').click()
      for (const panel of [northMar, northAna]) {
        const list = joint(panel)
        await list.getByText(/Preparaciones de tus turnos/).click()
        await expect(list).toContainText(/2[.,]5 porciones/)
      }
      expect((await accounts.mar.send({ type: 'kitchen' })).kitchen?.combined).toMatchObject({ monday: nextMonday })
      expect((await accounts.ana.send({ type: 'readFood' })).food?.stock.pantry ?? []).toEqual([])
      for (const actor of [accounts.eva, accounts.luis]) {
        expect((await actor.send({ type: 'kitchen' })).kitchen?.combined).toBeUndefined()
      }

      await test.step('El acuerdo de compra requiere dos confirmaciones al pasar a quincena y mes', async () => {
        let marPanel = northMar
        let anaPanel = northAna
        const endpoint = origin + '/account'
        let permissionWrites = 0
        const losePermissionReceipt = async (route: Route) => {
          if (route.request().postDataJSON()?.type !== 'shareKitchen') return route.continue()
          permissionWrites++
          const saved = await route.fetch({ maxRetries: 0 })
          expect(saved.status()).toBe(200)
          await route.abort('internetdisconnected')
        }
        async function changePeriod(page: Page, panel: Locator, value: string) {
          await button(panel, 'Cerrar').click()
          const period = page.getByLabel('Período del menú')
          await period.selectOption(value)
          await expect(period).toHaveValue(value)
          await button(page, 'Compras').click()
          await button(page, 'Compra conjunta').click()
          const kitchen = page.getByRole('dialog', { name: 'Compras del hogar', exact: true })
          await expect(kitchen.getByRole('form', { name: 'Permiso de compras' })).toBeVisible()
          await expect(joint(kitchen)).toHaveCount(0)
          return kitchen
        }
        async function authorize(panel: Locator, partner: string, days: number) {
          const person = panel.getByRole('checkbox', { name: partner, exact: true })
          await expect(person).not.toBeChecked()
          await person.check()
          await expect(button(panel, 'Confirmar permiso')).toBeDisabled()
          await panel.locator('summary').filter({ hasText: /^Turnos compartidos/ }).click()
          const dates = panel.getByLabel('Fecha de cocina')
          await expect(dates.getByRole('option')).toHaveCount(days)
          await dates.selectOption(nextMonday)
          const dinner = panel.locator('label').filter({ hasText: /^Cena/ }).locator('select')
          await expect(dinner).toHaveValue('individual')
          await dinner.selectOption('shared')
          await panel.getByRole('checkbox', { name: /Autorizo la compra conjunta/ }).check()
          await button(panel, 'Confirmar permiso').click()
          await expect(panel.getByText('Compras con ' + partner + '.', { exact: true })).toBeVisible()
        }

        const periods = [
          { value: '14', selection: { start: nextMonday, days: 14 }, days: 14 },
          { value: '2026-12', selection: { month: '2026-12' }, days: 31 },
        ]
        for (const { value, selection, days } of periods) {
          marPanel = await changePeriod(mar, marPanel, value)
          expect((await accounts.ana.send({ type: 'kitchen' })).kitchen?.share).toBeNull()
          anaPanel = await changePeriod(nextAna, anaPanel, value)
          await authorize(marPanel, 'Ana', days)
          await expect(marPanel.getByText(/La lista aparecerá cuando todos confirmen/)).toBeVisible()
          await expect(joint(marPanel)).toHaveCount(0)
          expect((await accounts.mar.send({ type: 'kitchen' })).kitchen?.combined).toBeUndefined()
          if (days === 31) await nextAna.route(endpoint, losePermissionReceipt)
          try {
            await authorize(anaPanel, 'Mar', days)
            await expect(anaPanel.getByText('Permiso guardado.', { exact: true })).toBeVisible()
          } finally {
            if (days === 31) await nextAna.unroute(endpoint, losePermissionReceipt)
          }
          await button(marPanel, 'Actualizar lista').click()
          for (const panel of [marPanel, anaPanel]) {
            const list = joint(panel)
            await list.getByText(/Preparaciones de tus turnos/).click()
            await expect(list).toContainText(/2[.,]5 porciones/)
            const fresh = list.getByLabel('Vista de compras')
            await fresh.selectOption('2026-12-28')
            await expect(fresh).toHaveValue('2026-12-28')
          }
          const { kitchen } = await accounts.mar.send({ type: 'kitchen' })
          expect(kitchen?.combined?.period).toEqual(selection)
          expect(kitchen?.combined?.personal).toHaveLength(days)
          expect((await accounts.mar.send({ type: 'readFood' })).food?.stock.pantry).toEqual(northPantry)
        }

        expect(permissionWrites).toBe(1)
        const before = (await accounts.ana.send({ type: 'kitchen' })).kitchen!
        await nextAna.route(endpoint, losePermissionReceipt)
        try {
          await button(anaPanel, 'Retirar permiso').click()
          await expect(anaPanel.getByText('Permiso retirado.', { exact: true })).toBeVisible()
        } finally {
          await nextAna.unroute(endpoint, losePermissionReceipt)
        }
        expect(permissionWrites).toBe(2)
        expect((await accounts.ana.send({ type: 'kitchen' })).kitchen).toMatchObject({
          revision: before.revision + 1, share: null,
        })
        expect((await accounts.mar.send({ type: 'kitchen' })).kitchen?.combined).toBeUndefined()

        let releaseResponse!: () => void
        const response = new Promise<void>(resolve => { releaseResponse = resolve })
        let requested = false
        const delayRead = async (route: Route) => {
          const command = route.request().postDataJSON() as AccountCommand | null
          if (command?.type === 'kitchen') requested = true
          if (command?.type === 'readFood' || command?.type === 'kitchen' || command?.type === 'view') await response
          try {
            await route.continue()
          } catch (error) {
            if (!(error instanceof Error) || !error.message.includes('Route is already handled!')) throw error
          }
        }
        await mar.route(endpoint, delayRead)
        try {
          await expect(joint(marPanel)).toBeVisible()
          await mar.evaluate(() => window.dispatchEvent(new Event('focus')))
          await expect(joint(marPanel)).toHaveCount(0)
          await expect.poll(() => requested).toBe(true)
          await expect(marPanel.getByRole('status')).toHaveText('Consultando la compra…')
        } finally {
          releaseResponse()
          await mar.unrouteAll({ behavior: 'wait' })
        }
        await expect(marPanel.getByText(/La lista aparecerá cuando todos confirmen/)).toBeVisible()
        await expect(joint(marPanel)).toHaveCount(0)
      })
    })
    await test.step('Eva pierde acceso al salir y recupera el mismo plan con una invitación nueva', async () => {
      const { view: before } = await accounts.eva.send({ type: 'view' })
      const profileId = before.snapshot!.profile.id
      const household = before.family!.households.find(home => home.name === 'Sur')!
      await button(eva, 'Mi perfil').click()
      await button(eva.getByRole('dialog', { name: 'Mi perfil', exact: true }), 'Salir de la familia').click()
      await button(eva, 'Confirmar salida').click()
      await expect(eva.getByRole('heading', { name: 'Tu historial se conserva' })).toBeVisible()
      await expect(button(eva, 'Inicio')).toHaveCount(0)

      const { view: inactive } = await accounts.eva.send({ type: 'view' })
      expect(inactive).toMatchObject({ status: 'inactive' })
      expect(inactive.family).toBeUndefined()
      expect(inactive.snapshot).toBeUndefined()
      expect((await accounts.eva.post({ type: 'readDiary' })).status()).toBe(403)
      const { view: reduced } = await accounts.mar.send({ type: 'view' })
      expect(reduced.family!.members.some(member => member.id === profileId)).toBe(false)

      const stale = await signIn('eva', nextMonday, '09:00', false, '/#invite=' + evaToken)
      await button(stale, 'Aceptar invitación').click()
      await expect(stale.getByRole('alert')).toContainText('No se pudo aceptar la invitación')
      await expect(stale.getByRole('heading', { name: 'Tu historial se conserva' })).toBeVisible()
      await stale.context().close()

      const { invitationToken } = await accounts.mar.send({
        type: 'invite', role: 'member', email: 'eva@example.test', householdId: household.id,
      })
      const fresh = await signIn('eva', nextMonday, '09:00', false, '/#invite=' + invitationToken!)
      await button(fresh, 'Aceptar invitación').click()
      await expect(button(fresh, 'Inicio')).toBeVisible()
      await expect(fresh.getByRole('form', { name: 'Cuestionario inicial' })).toHaveCount(0)
      const { view: restored } = await accounts.eva.send({ type: 'view' })
      expect(restored.snapshot).toEqual(before.snapshot)
      expect(restored.family!.id).toBe(before.family!.id)
      expect(restored.family!.members.filter(member => member.id === profileId)).toEqual([
        expect.objectContaining({ householdId: household.id, role: 'member' }),
      ])
    })
    await test.step('El último cupo se comparte entre los hogares y solo una invitación simultánea entra', async () => {
      const { view } = await accounts.mar.send({ type: 'view' })
      const homes = view.family!.households
      const north = homes.find(home => home.name === 'Norte')!.id
      const south = homes.find(home => home.name === 'Sur')!.id
      async function inviteTo(name: string, householdId: string) {
        const { invitationToken } = await accounts.mar.send({
          type: 'invite', role: 'member', email: name + '@example.test', householdId,
        })
        return invitationToken!
      }
      const diego = await account(request, origin, 'diego')
      await diego.send({ type: 'acceptInvite', token: await inviteTo('diego', south), age: example.age })
      expect((await accounts.mar.send({ type: 'view' })).view.family?.members).toHaveLength(4)
      const candidates = []
      for (const [name, home] of [['juan', north], ['julia', south]] as const) {
        const token = await inviteTo(name, home)
        const page = await signIn(name, nextMonday, '09:00', false, '/#invite=' + token)
        await page.getByLabel('Edad en años cumplidos').fill(name === 'julia' ? '16' : String(example.age))
        candidates.push({ name, home, page })
      }

      function acceptance(page: Page) {
        return page.waitForResponse(response => response.url() === origin + '/account' &&
          response.request().method() === 'POST' && response.request().postDataJSON().type === 'acceptInvite')
      }
      const results = await Promise.all(candidates.map(async candidate => {
        const response = acceptance(candidate.page)
        await button(candidate.page, 'Aceptar invitación').click()
        return { ...candidate, status: (await response).status() }
      }))
      expect(results.map(result => result.status).sort()).toEqual([200, 409])
      const admitted = results.find(result => result.status === 200)!
      const waiting = results.find(result => result.status === 409)!
      await expect(admitted.page.getByRole('form', { name: 'Cuestionario inicial' })).toBeVisible()
      await expect(waiting.page.getByRole('alert')).toContainText('No se pudo aceptar')
      await expect(waiting.page.getByRole('form', { name: 'Cuestionario inicial' })).toHaveCount(0)

      const full = (await accounts.mar.send({ type: 'view' })).view.family!
      const acceptedMember = full.members.find(member => member.name.toLowerCase() === admitted.name)
      expect(full.members).toHaveLength(5)
      expect(acceptedMember).toMatchObject({ householdId: admitted.home, role: 'member' })
      expect(full.members.some(member => member.name.toLowerCase() === waiting.name)).toBe(false)
      const waitingAccount = await account(request, origin, waiting.name)
      const { view: waitingView } = await waitingAccount.send({ type: 'view' })
      expect(waitingView.status).toBe('invitedOnly')
      expect(waitingView.family).toBeUndefined()
      expect(waitingView.snapshot).toBeUndefined()

      await diego.send({ type: 'leave', confirm: true })
      const recovered = acceptance(waiting.page)
      await button(waiting.page, 'Aceptar invitación').click()
      expect((await recovered).status()).toBe(200)
      await expect(waiting.page.getByRole('form', { name: 'Cuestionario inicial' })).toBeVisible()
      const final = (await accounts.mar.send({ type: 'view' })).view.family!
      expect(final.members).toHaveLength(5)
      expect(final.members).toContainEqual(acceptedMember)
      expect(final.members.find(member => member.name.toLowerCase() === waiting.name))
        .toMatchObject({ householdId: waiting.home, role: 'member' })
      expect(final.members.some(member => member.name === 'Diego')).toBe(false)
    })

    await test.step('La ficha adulta distingue dos variaciones y la adolescente conserva su bitácora privada', async () => {
      const nextThursday = '2026-12-24'
      await serverTime(nextThursday)
      const julia = await account(request, origin, 'julia')
      const teen = await julia.send({ type: 'saveJournal', revision: 0,
        day: { date: nextThursday, weight: { unit: 'lb', value: 131.7 }, measures: { waist: 73.4 } } })
      expect(teen.journal?.records).toMatchObject([{ adult: false }])
      // El jueves la variación semanal tiene signo opuesto a la acumulada.
      for (const [revision, date, value] of [
        [0, monday, 160.5], [1, nextMonday, 164], [2, nextThursday, 162.5],
      ] as const) {
        await accounts.mar.send({ type: 'saveJournal', revision,
          day: { date, weight: { unit: 'lb', value }, measures: { waist: 81.3 } } })
      }
      const { board } = await accounts.ana.send({ type: 'familyBoard' })
      expect(board?.members.find(row => row.name === 'Mar')?.weight).toEqual({
        unit: 'lb', initial: { value: 160.5 }, current: { value: 162.5 },
        thisWeek: { direction: 'Bajó', delta: -1.5 }, sinceStart: { direction: 'Subió', delta: 2 },
      })
      expect(board?.members.find(row => row.name === 'Julia')).not.toHaveProperty('weight')
      expect(JSON.stringify(board)).not.toMatch(/measures|waist|131\.7|73\.4|81\.3/)
      expect((await accounts.luis.send({ type: 'familyBoard' })).board?.members.map(row => row.name)).toEqual(['Luis'])

      const reader = await open('ana', nextThursday)
      await button(reader, 'Familia').click()
      await button(reader, 'Ver actividad familiar').click()
      const adult = activity(reader).getByRole('region', { name: 'Mar', exact: true })
      const adolescent = activity(reader).getByRole('region', { name: 'Julia', exact: true })
      await expect(adult.locator('dt')).toHaveText(['Peso inicial', 'Peso actual', 'Esta semana', 'Desde el inicio'])
      await expect(adult.locator('dd')).toHaveText(['160.5 lb', '162.5 lb', 'Bajó 1.5 lb', 'Subió 2 lb'])
      await expect(adolescent).toContainText('Sin sesiones esta semana.')
      await expect(adolescent.locator('dl')).toHaveCount(0)
      await expect(activity(reader)).not.toContainText(/131[.,]7|73[.,]4|81[.,]3|\bcm\b/)

      await accounts.mar.send({ type: 'removeJournal', revision: 3, date: nextMonday })
      await reader.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(adult.locator('dd')).toHaveText(['160.5 lb', '162.5 lb', 'Sin registro', 'Subió 2 lb'])
      await expect(adolescent.locator('dl')).toHaveCount(0)
      await reader.context().close()
    })
  } finally {
    try {
      await Promise.all(contexts.map(context => context.close()))
    } finally {
      server.kill()
      await stopped
      await rm(dir, { recursive: true, force: true })
    }
  }
})
