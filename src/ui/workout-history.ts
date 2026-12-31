import { watchWorkoutReceipts } from '../integration/sync'
import { onPageResume } from './page-resume'

/** Mantiene una lectura por vista y descarta las respuestas anteriores a un cierre o reconexión. */
export function watchWorkoutHistory<T>(
  profileId: string,
  read: (signal: AbortSignal) => Promise<T>,
  receive: (value: T) => void,
  fail: () => void,
) {
  let pending: { controller: AbortController; reconnected: boolean } | undefined
  function cancel() {
    pending?.controller.abort()
    pending = undefined
  }
  function offline() {
    if (pending) pending.reconnected = false
  }
  function refresh(event?: Event) {
    const reconnected = event?.type === 'online'
    if (pending && (!reconnected || pending.reconnected)) return
    cancel()
    if (document.hidden) return
    const request = { controller: new AbortController(), reconnected }
    pending = request
    const { signal } = request.controller
    void read(signal).then(value => {
      if (!signal.aborted) receive(value)
    }).catch(() => {
      if (!signal.aborted) fail()
    }).finally(() => {
      if (pending === request) pending = undefined
    })
  }
  refresh()
  const stop = onPageResume(refresh)
  window.addEventListener('offline', offline)
  const stopReceipts = watchWorkoutReceipts(profileId, () => {
    cancel()
    refresh()
  })
  return () => {
    cancel()
    stop()
    window.removeEventListener('offline', offline)
    stopReceipts()
  }
}
