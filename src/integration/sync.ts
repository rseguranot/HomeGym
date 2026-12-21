import type { AccountCommand, AccountResult } from '../contracts/accounts'
import { AccountRejection } from '../contracts/accounts'
import type { WorkoutReport } from '../contracts/workout'
import { trainingStore, type PendingSession } from '../training/storage'

export type AccountTransport = (
  command: AccountCommand,
  signal?: AbortSignal,
) => Promise<AccountResult>
export const trainingFinished = 'homegym:training-finished'
const workoutsSynced = 'homegym:workouts-synced'

export function watchWorkoutReceipts(profileId: string, refresh: () => void) {
  function receive(event: Event) {
    if (event instanceof CustomEvent && event.detail === profileId) refresh()
  }
  window.addEventListener(workoutsSynced, receive)
  return () => window.removeEventListener(workoutsSynced, receive)
}

export function workoutReport(profileId: string, { session }: PendingSession): WorkoutReport {
  if (session.profileId !== profileId || session.mode.type !== 'finished')
    throw new Error('No hay un cierre válido para este perfil.')
  const { plan, revision, startedAtMs, activeMs, blockIndex, sets, mode } = session
  return {
    profileId,
    workoutId: plan.workoutId,
    revision,
    startedAtMs,
    endedAtMs: mode.endedAtMs,
    activeMs,
    blockIndex,
    minutes: plan.minutes,
    location: plan.location,
    equipment: [...plan.equipment],
    ...(plan.focus && { focus: plan.focus }),
    sets: sets.map(({ coached, corrected }) => ({ coached, corrected })),
    feedback: mode.feedback,
  }
}

/** La cola solo descarta el resultado si el servidor confirma exactamente este cierre. */
export function flushWorkouts(profileId: string, send: AccountTransport) {
  return trainingStore.syncFinished(profileId, async (item, signal) => {
    signal.throwIfAborted()
    const report = workoutReport(profileId, item)
    let response: AccountResult
    try {
      response = await send({ type: 'recordWorkout', idempotencyKey: item.idempotencyKey, report }, signal)
    } catch (error) {
      if (error instanceof AccountRejection && error.status === 409 && error.code === 'workout-closure-conflict')
        return 'conflict'
      throw error
    }
    const { view, receipt } = response
    if (
      view.status !== 'active' ||
      view.snapshot?.profile.id !== profileId ||
      receipt?.idempotencyKey !== item.idempotencyKey ||
      receipt.workoutId !== report.workoutId ||
      receipt.revision !== report.revision
    ) {
      throw new Error('Falta confirmar la sesión de este perfil.')
    }
  })
}

/** El controlador se desmonta al salir, cambiar de cuenta o perder la membresía. */
export function watchTrainingSync(
  profileId: string,
  send: AccountTransport,
  onPending: (notice: string) => void,
) {
  let stopped = false,
    sending = false,
    repeat = false
  let delayed: ReturnType<typeof setTimeout> | undefined
  let delay = 15000
  // Un cierre en conflicto necesita revisión. No insistir con el mismo contenido
  // en cada reconexión ni bloquear los envíos de las demás sesiones.
  const rejected = new Set<string>()
  let conflicts = 0
  const transport: AccountTransport = async (cmd, signal) => {
    if (cmd.type !== 'recordWorkout') throw new Error('Envío incompatible.')
    if (rejected.has(cmd.idempotencyKey)) {
      conflicts++
      throw new Error('Pendiente de revisión.')
    }
    try {
      return await send(cmd, signal)
    } catch (error) {
      if (error instanceof AccountRejection && [400, 403, 409, 413].includes(error.status) &&
          error.code !== 'workout-closure-conflict') {
        rejected.add(cmd.idempotencyKey)
        conflicts++
      }
      throw error
    }
  }
  async function update() {
    if (stopped || document.hidden) return
    if (sending) {
      repeat = true
      return
    }
    sending = true
    conflicts = 0
    clearTimeout(delayed)
    let pending = true
    let storedConflict = false
    let sent = 0
    try {
      if (navigator.onLine) {
        const result = await flushWorkouts(profileId, transport)
        sent = result.sent
        pending = result.failed > conflicts
        storedConflict = await trainingStore.hasWorkoutConflict(profileId)
      } else {
        const saved = await trainingStore.pendingWorkoutState(profileId)
        pending = saved.pending
        storedConflict = saved.conflict
      }
    } catch {
      /* IndexedDB puede no estar disponible. Se reintenta sin perder la sesión. */
    }
    sending = false
    if (stopped) return
    if (sent) window.dispatchEvent(new CustomEvent(workoutsSynced, { detail: profileId }))
    onPending(
      storedConflict || conflicts
        ? 'Quedó un entrenamiento en este dispositivo que el servidor no pudo aceptar.'
        : pending
          ? 'Sincronización de entrenamientos pendiente. Volveremos a intentarlo.'
          : '',
    )
    if (repeat) {
      repeat = false
      void update()
    } else if (pending && navigator.onLine) {
      delayed = setTimeout(update, delay)
      delay = Math.min(300000, delay * 2)
    } else delay = 15000
  }
  window.addEventListener('online', update)
  window.addEventListener('offline', update)
  window.addEventListener(trainingFinished, update)
  document.addEventListener('visibilitychange', update)
  void update()
  return () => {
    stopped = true
    clearTimeout(delayed)
    window.removeEventListener('online', update)
    window.removeEventListener('offline', update)
    window.removeEventListener(trainingFinished, update)
    document.removeEventListener('visibilitychange', update)
    trainingStore.cancelSync(profileId)
  }
}
