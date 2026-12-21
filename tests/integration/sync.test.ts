// @vitest-environment node
import 'fake-indexeddb/auto'
import { expect, it, vi, afterEach } from 'vitest'
import { trainingStore as store } from '../../src/training/storage'
import { flushWorkouts, trainingFinished, watchTrainingSync, watchWorkoutReceipts, type AccountTransport } from '../../src/integration/sync'
import { account } from '../progress/fixtures'
import { prepareWorkout } from '../../src/integration/prepare'
import { generatePlan } from '../../src/domain/plan'
import { example } from '../domain/example'
import type { AccountCommand } from '../../src/contracts/accounts'
import { AccountRejection } from '../../src/contracts/accounts'

const view = account()
const profileId = view.snapshot!.profile.id
const plan = generatePlan(profileId, example, 1, new Date(2026, 11, 16, 12))
const workout = prepareWorkout(
  { ...view.snapshot!, answers: example, active: plan },
  profileId,
  plan.monday,
)
const now = Date.UTC(2026, 11, 16)
const success: AccountTransport = async (cmd) => {
  if (cmd.type !== 'recordWorkout') throw new Error('Se esperaba un cierre')
  return {
    view,
    receipt: {
      revision: cmd.report.revision,
      idempotencyKey: cmd.idempotencyKey,
      workoutId: cmd.report.workoutId,
    },
  }
}

async function complete(sessionPlan = workout) {
  await store.start(profileId, sessionPlan, now)
  await store.step(profileId, sessionPlan.workoutId, {
    type: 'command',
    atMs: now + sessionPlan.durationMs,
    id: 'fin',
    source: 'touch',
    command: { type: 'feedback', feedback: { difficulty: 'Fácil', feeling: 'Bien' } },
  })
}

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await store.deleteProfile(profileId)
})

it('un recibo ausente, de otro titular o de otra revisión no vacía la cola', async () => {
  await complete()
  const ids = new Set<string>()
  for (const fault of ['missing', 'profile', 'revision', 'workoutId', 'key']) {
    const result = await flushWorkouts(profileId, async (cmd) => {
      const good = await success(cmd)
      ids.add(good.receipt!.idempotencyKey)
      if (fault === 'missing') return { view }
      if (fault === 'profile')
        return { ...good, view: account({ profileId: 'b', familyId: 'grupo' }) }
      if (fault === 'revision') good.receipt!.revision++
      if (fault === 'workoutId') good.receipt!.workoutId = 'otro'
      if (fault === 'key') good.receipt!.idempotencyKey = 'otro'
      return good
    })
    expect(result).toEqual({ sent: 0, failed: 1 })
  }
  expect(ids.size).toBe(1)
  expect(await flushWorkouts(profileId, success)).toEqual({ sent: 1, failed: 0 })
  expect(await flushWorkouts(profileId, success)).toEqual({ sent: 0, failed: 0 })
})

it('avisa del cierre guardado sin conexión y espera a que vuelva la red para enviarlo', async () => {
  const target = new EventTarget()
  const network = { onLine: false }
  vi.stubGlobal('window', target)
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  vi.stubGlobal('navigator', network)
  const notice = vi.fn()
  const send = vi.fn<AccountTransport>(success)
  const refresh = vi.fn()
  const refreshOther = vi.fn()
  const stopRefresh = watchWorkoutReceipts(profileId, refresh)
  const stopOther = watchWorkoutReceipts('otro-perfil', refreshOther)
  const stop = watchTrainingSync(profileId, send, notice)
  try {
    await vi.waitFor(() => expect(notice).toHaveBeenLastCalledWith(''))
    await complete()
    target.dispatchEvent(new Event(trainingFinished))
    await vi.waitFor(() => expect(notice).toHaveBeenLastCalledWith(expect.stringContaining('pendiente')))
    expect(send).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
    network.onLine = true
    target.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(notice).toHaveBeenLastCalledWith(''))
    expect(send).toHaveBeenCalledOnce()
    expect(refresh).toHaveBeenCalledOnce()
    expect(refreshOther).not.toHaveBeenCalled()
    expect(await store.pendingWorkoutState(profileId)).toEqual({ pending: false, conflict: false })
  } finally {
    stop()
    stopRefresh()
    stopOther()
  }
})
it('un 409 sin código conserva el cierre para un intento posterior', async () => {
  await complete()
  const target = new EventTarget()
  vi.stubGlobal('window', target)
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  vi.stubGlobal('navigator', { onLine: true })
  const notice = vi.fn()
  const send = vi.fn(async () => {
    throw new AccountRejection(409, 'Otro cierre')
  })
  const stop = watchTrainingSync(profileId, send, notice)
  try {
    await vi.waitFor(() =>
      expect(notice).toHaveBeenCalledWith(expect.stringContaining('no pudo aceptar')),
    )
    target.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(notice).toHaveBeenCalledTimes(2))
    expect(send).toHaveBeenCalledOnce()
  } finally {
    stop()
  }
  expect(await flushWorkouts(profileId, success)).toEqual({ sent: 1, failed: 0 })
})

it('conserva un rechazo definitivo al reabrir y sincroniza otro cierre del mismo perfil', async () => {
  await complete()
  const anotherDay = plan.days.find(day => day.date !== plan.monday && day.workout)!
  const anotherWorkout = prepareWorkout({ ...view.snapshot!, answers: example, active: plan }, profileId, anotherDay.date)
  await complete(anotherWorkout)
  const target = new EventTarget()
  vi.stubGlobal('window', target)
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  vi.stubGlobal('navigator', { onLine: true })
  const notices = vi.fn()
  const send = vi.fn<AccountTransport>(async command => {
    if (command.type === 'recordWorkout' && command.report.workoutId === workout.workoutId)
      throw new AccountRejection(409, 'Otro cierre', 'workout-closure-conflict')
    return success(command)
  })
  const stop = watchTrainingSync(profileId, send, notices)
  try {
    await vi.waitFor(() => expect(notices).toHaveBeenCalledWith(expect.stringContaining('no pudo aceptar')))
    expect(send).toHaveBeenCalledTimes(2)
    expect(await store.hasWorkoutConflict(profileId)).toBe(true)
  } finally {
    stop()
  }

  const reopened = vi.fn<AccountTransport>(success)
  const nextNotice = vi.fn()
  const close = watchTrainingSync(profileId, reopened, nextNotice)
  try {
    await vi.waitFor(() => expect(nextNotice).toHaveBeenCalledWith(expect.stringContaining('no pudo aceptar')))
    target.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(nextNotice).toHaveBeenCalledTimes(2))
    expect(reopened).not.toHaveBeenCalled()
    expect(await store.finished(profileId)).toHaveLength(2)
    expect(await store.hasWorkoutConflict('otro-perfil')).toBe(false)
  } finally {
    close()
  }
})
it('un cambio de perfil durante una solicitud cancela la confirmación sin perder el cierre', async () => {
  await complete()
  const target = new EventTarget()
  vi.stubGlobal('window', target)
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  const network = { onLine: false }
  vi.stubGlobal('navigator', network)
  const notice = vi.fn()
  let started!: (cmd: AccountCommand) => void
  const sent = new Promise<AccountCommand>((resolve) => {
    started = resolve
  })
  const stop = watchTrainingSync(
    profileId,
    (cmd, signal) =>
      new Promise((resolve) => {
        signal!.addEventListener('abort', () => resolve(success(cmd)), { once: true })
        started(cmd)
      }),
    notice,
  )
  network.onLine = true
  target.dispatchEvent(new Event('online'))
  const request = await sent
  expect(request.type).toBe('recordWorkout')
  expect(JSON.stringify(request)).not.toMatch(/commandIds|transcript|@example|movements/)
  notice.mockClear()
  stop()
  target.dispatchEvent(new Event('online'))
  expect(await flushWorkouts(profileId, success)).toEqual({ sent: 1, failed: 0 })
  expect(notice).not.toHaveBeenCalled()
})
