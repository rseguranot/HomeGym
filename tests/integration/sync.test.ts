// @vitest-environment node
import 'fake-indexeddb/auto'
import { expect, it, vi, afterEach } from 'vitest'
import { trainingStore as store } from '../../src/training/storage'
import { flushWorkouts, watchTrainingSync, type AccountTransport } from '../../src/integration/sync'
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
const identity = [profileId, workout.workoutId] as const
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

async function complete() {
  await store.start(profileId, workout, now)
  await store.step(...identity, {
    type: 'command',
    atMs: now + workout.durationMs,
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
it('un conflicto conserva el cierre y evita reenviar el mismo contenido en cada reconexión', async () => {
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
  stop()
  target.dispatchEvent(new Event('online'))
  expect(await flushWorkouts(profileId, success)).toEqual({ sent: 1, failed: 0 })
  expect(notice).not.toHaveBeenCalled()
})
