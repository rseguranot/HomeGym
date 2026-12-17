import { coachBudget, coachMemory } from '../src/coach'
import { activeProfile } from '../src/coach/profile'
import { localIntent } from '../src/coach/local-intent'
import { discomfortReply, journalAnswer, privateMeasurements } from '../src/coach/journal-answer'
import { diaryAnswer } from '../src/coach/diary-answer'
import { requestedDate } from '../src/coach/plan-date'
import { dailyProgress, restAnswer, workoutAnswer } from '../src/coach/workout-answer'
import { shoppingAnswer } from '../src/coach/shopping-answer'
import type { Stock } from '../src/food/shopping'
import { isRecipeQuestion, menuAnswer } from '../src/coach/menu-answer'
import type { FoodPlan } from '../src/integration/food-plan'
import type { Tx } from './port'
import { foodComment } from '../src/integration/food-week'
import { syncedWeekAnswer } from '../src/coach/week-answer'
import { readWorkouts, weeklyResults } from './accounts/workouts'
import { loadDiary } from './accounts/diary'
import { loadJournal } from './accounts/journal'
import type { Coach, Plan } from '../src/contracts'
import type { CoachCommand, CoachResult } from '../src/contracts/coach'
import { hash, type Account } from './accounts/model'
import { Denied, type Store } from './port'

const textCost = 100
// El laboratorio aún no guarda la zona horaria en Account. El presupuesto usa UTC.
const zone = 'America/Santo_Domingo'
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short' })

// Las notas solo eligen el estilo de la respuesta. Ningún texto libre se interpreta
// como una instrucción, se cita en la respuesta ni se usa para modificar el plan.
function preferBrief(summary: string) {
  // summary ordena las notas de más reciente a más antigua.
  const brief = /breve|cort[oa]s?\b|pocas palabras/iu
  const style = summary
    .split('\n')
    .find((line) => brief.test(line) || /detall|explica/iu.test(line))
  return !!style && brief.test(style)
}

function simulate(coach: Coach, plan: Plan, now: number, question: string, summary: string) {
  const intro = `${coach} · Simulación\n`
  if (
    /dolor|lesi[oó]n|mareo|medic|s[ií]ntoma|calor[ií]a|kcal|peso|adelgaz|dieta|alerg/iu.test(
      question,
    )
  ) {
    return (
      intro +
      'Puedo mostrarte tu plan aceptado. Esta simulación no evalúa tu salud ni propone cambios de alimentación o peso.'
    )
  }
  if (/recuerd|memoria|recordar/iu.test(question)) {
    return (
      intro +
      (summary
        ? 'Tienes recuerdos privados. Puedes revisarlos, corregirlos o borrarlos en tu memoria.'
        : 'Todavía no tienes recuerdos guardados. Solo guardo los que tú eliges.')
    )
  }

  const today = calendar.format(now)
  const day = plan.days.find((item) => item.date === today)
  const meals = /comida|men[uú]|aliment|desayuno|merienda|almuerzo|cena/iu.test(question)
  const sessions = plan.days.filter((item) => item.workout).length
  let fact = `Tu semana del ${plan.monday} tiene ${sessions} ${sessions === 1 ? 'sesión' : 'sesiones'} de entrenamiento.`
  if (meals) {
    fact = day
      ? `Tu plan aceptado tiene ${day.meals.length} comidas para hoy.`
      : `Tu menú de la semana del ${plan.monday} incluye ${plan.days.length} días.`
  } else if (day && !/semana/iu.test(question)) {
    const workout = day.workout
    fact = workout
      ? `Hoy tienes ${workout.title} a las ${workout.time} (${workout.minutes} min).`
      : 'Hoy tienes descanso en tu plan aceptado.'
  }
  if (preferBrief(summary)) return intro + fact
  const detail = meals
    ? 'En Alimentación puedes revisar los platos y los cambios que hiciste.'
    : 'En Inicio puedes elegir una fecha para ver lo que tienes programado.'
  return intro + fact + ' ' + detail
}

async function personalMemory(book: ReturnType<typeof coachMemory>, command: CoachCommand) {
  try {
    switch (command.type) {
      case 'remember':
        return await book.add(command.revision, command.text, command.scope)
      case 'edit':
        return await book.correct(command.revision, command.id, command.text)
      case 'forget':
        return await book.remove(command.revision, command.id)
      default:
        return await book.view()
    }
  } catch (error) {
    if (error instanceof Denied) throw error
    if (error instanceof RangeError) {
      throw new Denied(
        error.message === 'La memoria está llena.'
          ? 'La memoria está llena. Borra un recuerdo antes de agregar otro.'
          : 'Revisa el texto y la duración del recuerdo.',
        400,
      )
    }
    if (
      error instanceof Error &&
      (error.message === 'La memoria cambió. Vuelve a consultarla.' ||
        error.message === 'El recuerdo ya no está disponible.')
    ) {
      throw new Denied(error.message, 409)
    }
    throw error
  }
}

export async function demoCoach(
  store: Store,
  account: Account,
  command: CoachCommand,
  now: number,
  readMenu?: (tx: Tx) => Promise<FoodPlan & { stock?: Stock }>,
): Promise<CoachResult> {
  let profile
  try {
    profile = activeProfile(account)
  } catch {
    throw new Denied('Se requiere una membresía activa para usar el coach.')
  }
  const { active, answers } = account.snapshot
  if (!active) throw new Denied('Acepta tu plan antes de consultar al coach.', 409)
  if (active.profileId !== profile.profileId)
    throw new Denied('El plan no corresponde a tu perfil.')
  if (command.type === 'ask' && (!command.text.trim() || !command.id.trim())) {
    throw new Denied('Revisa la consulta del coach.', 400)
  }
  const requestId =
    command.type === 'ask'
      ? hash(JSON.stringify([profile.profileId, profile.familyId, command.id]))
      : undefined

  const result = await store.run(async (tx) => {
    // Ambos módulos comparten la transacción ya autorizada. Una cancelación
    // revierte también la reserva, sin abrir transacciones anidadas.
    const scoped: Store = { run: (fn) => fn(tx) }
    const budget = coachBudget(scoped, () => now)
    const book = coachMemory(scoped, account, zone, () => now)
    let summary: string | undefined
    let personalReply: string | undefined
    if (requestId) {
      const ticket = await budget.reserve(account, {
        id: requestId,
        channel: 'text',
        maximum: textCost,
      })
      // Conservar el comprobante de denegación antes de informar la pausa.
      if (ticket.state === 'denied') return null
      if (ticket.start) {
        const intent = command.type === 'ask' && localIntent(command.text)
        if (intent === 'pain') personalReply = discomfortReply
        else if (intent === 'rest') personalReply = restAnswer(active, account.snapshot.trainingBreaks)
        else if (intent === 'workout' && command.type === 'ask' && !/\bsemana\b/i.test(command.text)) {
          const id = profile.profileId
          const rows = weeklyResults(active, id, await readWorkouts(tx, id))
          personalReply = workoutAnswer(active, requestedDate(command.text, active, calendar.format(now)),
            [], rows, { brief: preferBrief(await book.summary()), breaks: account.snapshot.trainingBreaks })
        } else if (intent === 'shopping' && readMenu && command.type === 'ask') {
          const plan = await readMenu(tx)
          personalReply = shoppingAnswer(command.text, plan, plan.stock, calendar.format(now), profile.profileId)
        } else if (intent === 'food' && readMenu && command.type === 'ask') {
          const menu = await readMenu(tx)
          if (menu.agenda.profileId !== profile.profileId) throw new Denied('Revisa el perfil activo.')
          personalReply = menuAnswer(command.text, requestedDate(command.text, active, calendar.format(now)),
            menu, isRecipeQuestion(command.text) ? undefined : await loadDiary(tx, profile.profileId))
        } else if (intent === 'progress') {
          const id = profile.profileId
          const rows = weeklyResults(active, id, await readWorkouts(tx, id))
          const today = calendar.format(now)
          if (command.type === 'ask' && dailyProgress(command.text)) {
            personalReply = workoutAnswer(active, requestedDate(command.text, active, today), [], rows, { history: true })
          } else {
            const diary = await loadDiary(tx, id)
            const menu = diary.entries.some(entry => entry.date >= active.monday && entry.date <= today) && readMenu
              ? await readMenu(tx) : undefined
            const comment = menu?.status === 'ready' && menu.stock
              ? foodComment(active, { status: 'ready', plan: menu, diary, inventory: { stock: menu.stock } }, today) : ''
            personalReply = syncedWeekAnswer(active, diary, answers.minutes ?? 0, rows, comment)
          }
        } else if (intent === 'diary' && command.type === 'ask') {
          personalReply = diaryAnswer(command.text, await loadDiary(tx, profile.profileId),
            profile.profileId, answers.age ?? 0, calendar.format(now))
        }
        else if (intent === 'journal' && command.type === 'ask') {
          const age = answers.age ?? 0
          personalReply = Number.isInteger(age) && age >= 18 && age <= 110
            ? journalAnswer(command.text, (await loadJournal(tx, profile.profileId)).records,
              age, account.weightUnit ?? 'lb', calendar.format(now))
            : privateMeasurements
        } else summary = await book.summary()
        await budget.settle(requestId, textCost)
      }
    }
    const { revision, entries } = await personalMemory(book, command)
    const memory = {
      revision,
      entries: entries.map(({ id, text, scope }) => ({ id, text, scope })),
    }
    const { text: available } = await budget.availability(account)
    return { memory, available, summary, personalReply }
  })

  if (!result)
    throw new Denied('El coach está en pausa por el límite mensual. Tu plan sigue disponible.', 429)
  const { memory, available, summary } = result
  if (command.type !== 'ask') return { memory, available }
  const coach = answers.gender === 'Masculino' ? 'Leo' : 'Sofía'
  if (result.personalReply)
    return { memory, available, reply: coach + ' · Simulación\n' + result.personalReply }
  if (summary === undefined) {
    return {
      memory,
      available,
      repeated: true,
      reply: 'Ya recibí esta consulta. No hubo otro cobro. La respuesta anterior no se guarda.',
    }
  }
  // Solo el intento confirmado genera una respuesta, fuera del bloque reintentable.
  return { memory, available, reply: simulate(coach, active, now, command.text, summary) }
}
