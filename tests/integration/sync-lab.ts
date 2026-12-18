import { login, sendCommand } from '../../src/data/accountClient'
import type { AccountView } from '../../src/contracts/accounts'
import { prepareAccountWorkout } from '../../src/integration/prepare'
import { flushWorkouts } from '../../src/integration/sync'
import { beginDeviceWorkout } from '../../src/integration/device-workout'
import { trainingStore } from '../../src/training/storage'
import { example } from '../domain/example'

let running: Awaited<ReturnType<typeof beginDeviceWorkout>>
let time = 0
export async function setup() {
  await login('lab-alex')
  await sendCommand({ type: 'createFamily', name: 'Prueba', household: 'Norte' })
  const draft = await sendCommand({
    type: 'planner',
    revision: 0,
    timeZone: 'America/La_Paz',
    action: { type: 'generate', answers: example },
  })
  const { view } = await sendCommand({
    type: 'planner',
    revision: draft.view.snapshot!.revision,
    action: { type: 'accept' },
  })
  return startWorkout(view, 0)
}
async function startWorkout(view: AccountView, index: number) {
  const day = view.snapshot!.active!.days.filter(day => day.workout)[index]
  const plan = prepareAccountWorkout(view, day.date, { minutes: 10 })
  const profile = view.snapshot!.profile.id
  const start = Date.now() - plan.durationMs
  time = start
  running = await beginDeviceWorkout({
    mode: 'account',
    view,
    date: day.date,
    deviceId: 'fixture',
    today: { minutes: 10 },
    clock: () => time,
    manual: true,
    render: () => {},
    onError: (e) => {
      throw e
    },
    onVoiceNotice: () => {},
  })
  await running.setVolumes({ voice: 0, music: 0 })
  return { profile, start, ms: plan.durationMs, date: day.date, workoutId: plan.workoutId }
}
export async function nextWorkout() {
  const { view } = await sendCommand({ type: 'view' })
  return startWorkout(view, 1)
}
export async function finish({ start, ms }: Awaited<ReturnType<typeof setup>>) {
  time = start + 60000
  await running.command({ type: 'correct', reps: 8 })
  time = start + ms
  await running.command({
    type: 'feedback',
    feedback: { difficulty: 'Adecuada', feeling: 'Prueba local' },
  })
  await running.close()
}
export const flush = (id: string) => flushWorkouts(id, sendCommand)
export const history = async () => (await sendCommand({ type: 'workoutHistory' })).workouts
export async function anotherDevice() {
  await login('lab-alex')
  return history()
}

export async function saveConflictingClosure() {
  const { view } = await sendCommand({ type: 'view' })
  const profile = view.snapshot!.profile.id
  const date = view.snapshot!.active!.days[0].date
  const plan = prepareAccountWorkout(view, date, { minutes: 2 })
  const now = Date.now()
  await trainingStore.start(profile, plan, now - plan.durationMs)
  await trainingStore.step(profile, plan.workoutId, {
    type: 'command', id: 'otro-cierre', atMs: now, source: 'touch',
    command: { type: 'feedback', feedback: { difficulty: 'Adecuada', feeling: 'Otro cierre local' } },
  })
  return profile
}

export const localClosures = (id: string) => trainingStore.finished(id)
