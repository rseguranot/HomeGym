import { expect, it } from 'vitest'
import { labCoach, labExecute, labOwner } from '../../server/lab-coach'
import { memoryStore } from '../../server/store'
import type { AccountCommand } from '../../src/contracts/accounts'
import type { CoachCommand } from '../../src/contracts/coach'
import { labProfiles } from '../../src/contracts/lab'
import { example } from '../domain/example'

const now = Date.UTC(2026, 11, 15, 2) // Lunes por la noche en Santo Domingo.
const access = { identity: labOwner, ownerSub: labOwner.sub, allowTeens: true, now }

async function setup(answers = example) {
  const store = memoryStore()
  const send = (cmd: AccountCommand, at = now) => store.run(tx => labExecute(tx, { ...access, now: at }, cmd))
  const created = await send({ type: 'createFamily', name: 'Demo', household: 'Casa' })
  const draft = await send({
    type: 'planner', revision: created.view.snapshot!.revision, timeZone: 'America/Santo_Domingo',
    action: { type: 'generate', answers },
  })
  const { view } = await send({ type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' } })
  const plan = view.snapshot!.active!
  const preview = {
    type: 'previewRoutine', date: plan.monday, revision: view.snapshot!.revision, text: 'Hoy quiero piernas veinte minutos sin equipo',
  } as const
  const coach = (cmd: CoachCommand, actor = access) => labCoach(store, actor, JSON.stringify(cmd), () => true)
  return { send, coach, plan, preview }
}

it('prepara el ajuste de una sola sesión sin cambiar el plan, reservar ni consumir presupuesto', async () => {
  const { send, coach, plan, preview } = await setup()
  const status = await coach({ type: 'status' })
  const routine = {
    date: preview.date, revision: preview.revision, workoutId: plan.days[0].workout!.id,
    options: { focus: 'piernas', minutes: 20, equipment: ['Sin equipo'] },
  }
  const result = await coach(preview)
  expect(result).toMatchObject({ ...status, routine })
  expect(result.reply).toMatch(/piernas.*20 minutos sin equipo.*sentadilla/i)
  expect((await coach(preview)).routine).toEqual(routine)
  expect(await coach({ type: 'status' })).toEqual(status)
  expect((await send({ type: 'view' })).view.snapshot?.active).toEqual(plan)
  const { period, global, family } = status.budget!
  await coach({ type: 'setBudget', period, global: 0, family: 0, expectedGlobal: global.limit, expectedFamily: family.limit })
  expect(await coach(preview)).toMatchObject({ routine, available: false, budget: {
    global: { spent: 0, held: 0 }, family: { spent: 0, held: 0 },
  } })
  expect(await send({
    type: 'reserveWorkout', starting: true, scheduledDate: routine.date, workoutId: routine.workoutId,
    revision: plan.revision, device: '79a90025-d8ac-4cd1-9c38-aa9ae8399c3a',
  })).toMatchObject({ workoutReserved: true })
  expect((await coach(preview)).routine).toBeUndefined()
})

it('respeta la reserva remota y distingue su vencimiento de una sesión ya iniciada', async () => {
  const { send, coach, plan, preview } = await setup()
  const reserve = {
    type: 'reserveWorkout', scheduledDate: preview.date, workoutId: plan.days[0].workout!.id,
    revision: plan.revision, device: '79a90025-d8ac-4cd1-9c38-aa9ae8399c3a',
  } as const
  await send(reserve)
  expect(await coach(preview)).toMatchObject({ reply: expect.stringMatching(/reservada/i) })
  expect((await coach(preview)).routine).toBeUndefined()
  const later = { ...access, now: now + 120 * 60_000 }
  const request = { ...preview, text: 'Quiero piernas 20 minutos sin equipo' }
  expect((await coach(request, later)).routine).toBeDefined()
  await send({ ...reserve, starting: true }, later.now)
  expect((await coach(request, { ...later, now: later.now + 120 * 60_000 })).routine).toBeUndefined()
})

it('valida fecha, revisión, identidad, descanso, duración y restricciones del titular', async () => {
  const { coach, plan, preview } = await setup({ ...example, limitations: ['Sin ejercicios de piso'] })
  const { date: tuesday } = plan.days[1]
  await expect(coach({ ...preview, revision: preview.revision + 1 })).rejects.toMatchObject({ status: 409 })
  await expect(coach({ ...preview, date: '2026-02-30' })).rejects.toMatchObject({ status: 400 })
  await expect(coach(preview, { ...access, identity: labProfiles[1] })).rejects.toMatchObject({ status: 403 })
  for (const [command, message] of [
    [{ ...preview, date: tuesday }, /selecciona el día de hoy/i],
    [{ ...preview, date: tuesday, text: 'Quiero piernas 20 minutos' }, /descanso/i],
    [{ ...preview, text: 'Quiero piernas 30 minutos' }, /20 minutos en el plan/i],
    [{ ...preview, text: 'Quiero abdomen 15 minutos' }, /restricciones/i],
    [{ ...preview, text: 'Me duele la rodilla. Quiero piernas 20 minutos' }, /molestia/i],
    [{ ...preview, text: 'Quiero piernas 20 minutos si tengo diabetes' }, /pídeme una zona/i],
  ] as const) {
    const result = await coach(command)
    expect(result.reply).toMatch(message)
    expect(result.routine).toBeUndefined()
  }
})

it('invalida una propuesta al programar un descanso dentro de la semana', async () => {
  const { send, coach, preview } = await setup()
  expect((await coach(preview)).routine).toBeDefined()
  const { view } = await send({
    type: 'planner', revision: preview.revision,
    action: { type: 'trainingBreak', from: preview.date, through: preview.date, paused: true },
  })
  await expect(coach(preview)).rejects.toMatchObject({ status: 409 })
  const updated = await coach({ ...preview, revision: view.snapshot!.revision })
  expect(updated.reply).toMatch(/descanso/i)
  expect(updated.routine).toBeUndefined()
})
