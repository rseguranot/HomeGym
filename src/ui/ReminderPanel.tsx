import { nextWeek } from '../domain/next-week'
import { readJournal, type Journal } from '../progress/journal'
import { validDate } from '../progress/core'
import { demoPhotoDates, photoDatesChanged } from '../progress/reminder-photos'
import { useEffect, useMemo, useRef, useState } from 'react'
import { clearAndroid, isAndroid, syncAndroid } from '../reminders/android'
import { backgroundEnabled, setBackground } from '../reminders/account-device'
import { hasNativeDemoPreferences, restoreNativeDemoPreferences, saveNativeDemoPreferences } from '../reminders/demo-native'
import { Bell, ChevronRight } from 'lucide-react'
import type { Snapshot } from '../contracts'
import { slots } from '../food/catalog'
import type { FoodState } from '../integration/food'
import type { AccountTransport } from '../integration/sync'
import { foodReminderInput } from '../integration/food-reminders'
import { planReminders, type ReminderInput } from '../reminders'
import { loadPreferences, savePreferences, markDelivered, wasDelivered, type Preferences } from '../reminders/preferences'
import { Modal, iso, label } from './Shared'
import { onPageResume } from './page-resume'
import { displayTime } from '../domain/display-time'
import { QuietHoursRow, TimeField } from './ReminderTime'

function clock() {
  const now = new Date()
  return { date: iso(now), time: now.toTimeString().slice(0, 5) }
}

type Remote = AccountTransport
type Settings = import('../contracts/accounts').ReminderSettings
type AccountPreferences = Settings['preferences']
class ReminderSaveUnconfirmed extends Error {}
export type ReadPhotoDates = (signal: AbortSignal) => Promise<readonly string[]>
type Props = { snapshot: Snapshot; food?: FoodState; home: boolean; readPhotoDates?: ReadPhotoDates }

export function ReminderPanel({ remote, ...props }: Props & { remote?: Remote }) {
  if (!remote) return <Panel {...props} key={props.snapshot.profile.id} />
  return <AccountPanel {...props} remote={remote} key={props.snapshot.profile.id} />
}

function preferenceSnapshot(preferences: AccountPreferences) {
  return JSON.stringify(preferences, (_key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    const record = value as Record<string, unknown>
    return Object.fromEntries(Object.keys(record).sort().map(key => [key, record[key]]))
  })
}

function watchReminderHistory<T>(read: (signal: AbortSignal) => Promise<T>, publish: (data?: T) => void,
  events: readonly string[]) {
  let pending: { controller: AbortController; reconnected: boolean; loading: boolean } | undefined
  function refresh(event?: Event) {
    const changed = !!event && events.includes(event.type)
    if (event && document.hidden && !changed) return
    const reconnected = event?.type === 'online'
    if (pending?.loading && !changed && (!reconnected || pending.reconnected)) return
    pending?.controller.abort()
    const request = { controller: new AbortController(), reconnected, loading: true }
    pending = request
    const { signal } = request.controller
    publish()
    void read(signal).then(data => {
      if (!signal.aborted) publish(data)
    }, () => { /* Sin datos verificados, los avisos de ese registro quedan suspendidos. */ })
      .finally(() => { request.loading = false })
  }
  refresh()
  const stop = onPageResume(refresh, () => {
    if (pending) pending.reconnected = false
  })
  for (const event of events) window.addEventListener(event, refresh)
  return () => {
    pending?.controller.abort()
    stop()
    for (const event of events) window.removeEventListener(event, refresh)
  }
}

function AccountPanel({ remote, ...props }: Props & { remote: Remote }) {
  const [settings, set] = useState<Settings>()
  const latest = useRef<Settings>(undefined)
  const scope = useRef<AbortController>(undefined)
  const reading = useRef<{ controller: AbortController; reconnected: boolean }>(undefined)
  const [failed, fail] = useState(false)
  const [attempt, retry] = useState(0)
  const id = props.snapshot.profile.id
  function cancelRefresh() {
    reading.current?.controller.abort()
    reading.current = undefined
  }
  function receive(result: Awaited<ReturnType<Remote>>) {
    const value = result.reminders
    if (!value || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
        result.view.snapshot?.profile.id !== id || result.view.status !== 'active')
      throw new Error('Revisa tu sesión.')
    if (!latest.current || latest.current.revision < value.revision) {
      latest.current = value
      set(value)
    }
    fail(false)
    return value
  }
  useEffect(() => {
    const controller = new AbortController()
    scope.current = controller
    return () => controller.abort()
  }, [remote, id])
  useEffect(() => {
    function refresh(event?: Event) {
      if (document.hidden) return
      const reconnected = event?.type === 'online'
      const pending = reading.current
      if (pending && (!reconnected || pending.reconnected)) return
      // Una lectura iniciada antes de recuperar la red puede seguir pendiente.
      pending?.controller.abort()
      const request = { controller: new AbortController(), reconnected }
      reading.current = request
      const { signal } = request.controller
      void remote({ type: 'readReminders' }, signal).then(result => {
        if (!signal.aborted) receive(result)
      }).catch(() => {
        if (!signal.aborted) fail(true)
      }).finally(() => {
        if (reading.current === request) reading.current = undefined
      })
    }
    refresh()
    const stop = onPageResume(refresh, () => {
      if (reading.current) reading.current.reconnected = false
    })
    return () => {
      stop()
      cancelRefresh()
    }
  }, [remote, id, attempt])
  return <>
    {failed && props.home && <button className="row" onClick={() => retry(n => n + 1)}>Volver a consultar mis recordatorios</button>}
    {settings && <Panel {...props} account={{ settings, remote, async save(revision, preferences) {
      const signal = scope.current?.signal
      if (!signal || signal.aborted) throw new Error('Revisa tu sesión.')
      let result: Awaited<ReturnType<Remote>>
      try {
        result = await remote({ type: 'saveReminders', revision, preferences })
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError'))) {
          retry(n => n + 1)
          throw error
        }
        // Una consulta anterior al guardado no puede confirmar los horarios
        // ni ocultar el reintento si también se pierde la comprobación.
        cancelRefresh()
        try {
          result = await remote({ type: 'readReminders' }, signal)
        } catch {
          if (!signal.aborted) fail(true)
          throw new ReminderSaveUnconfirmed()
        }
      }
      signal.throwIfAborted()
      let saved: Settings
      try { saved = receive(result) } catch {
        fail(true)
        throw new ReminderSaveUnconfirmed()
      }
      const current = latest.current
      const expected = preferenceSnapshot(preferences)
      if (saved.revision !== revision + 1 || current?.revision !== saved.revision ||
          preferenceSnapshot(current.preferences) !== expected || preferenceSnapshot(saved.preferences) !== expected) {
        throw new ReminderSaveUnconfirmed()
      }
    } }} />}
  </>
}

type Account = { settings: Settings; remote: Remote; save: (revision: number, prefs: AccountPreferences) => Promise<void> }

function Panel({ snapshot, food, home, account, readPhotoDates }: Props & { account?: Account }) {
  const remote = account?.remote
  const native = isAndroid()
  const durable = native && !remote && hasNativeDemoPreferences()
  const [saving, busy] = useState(false)
  const revision = useRef(0)
  const id = snapshot.profile.id
  const [local, select] = useState(() => account?.settings.preferences ?? loadPreferences(id))
  const [background, enable] = useState(() => !!remote && native && backgroundEnabled(id))
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (remote && native) void clearAndroid().catch(() => {})
    }
  }, [remote, native, id])
  const settings = account?.settings
  const prefs: Preferences = useMemo(() => settings
    ? { ...settings.preferences, background } : local, [settings, background, local])
  const [draft, edit] = useState<Preferences>()
  const [now, tick] = useState(clock)
  const [error, fail] = useState('')
  const [warning, warn] = useState('')
  const [nativeLoaded, setNativeLoaded] = useState(!durable)
  const [nativeReadError, setNativeReadError] = useState(false)
  const [nativeReadAttempt, retryNativeRead] = useState(0)
  useEffect(() => {
    if (!durable) return
    let active = true
    setNativeReadError(false)
    void restoreNativeDemoPreferences(id).then(value => {
      if (!active) return
      select(value)
      setNativeLoaded(true)
    }, () => {
      if (!active) return
      void clearAndroid().catch(() => {})
      setNativeReadError(true)
    })
    return () => { active = false }
  }, [durable, id, nativeReadAttempt])
  const ask = useRef(false)
  const [resume, refreshNative] = useState(0)
  useEffect(() => {
    if (!native) return
    const refresh = () => { if (!document.hidden) refreshNative(value => value + 1) }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [])
  const [shown, notify] = useState<string[]>([])
  const age = snapshot.answers.age ?? 0
  const canTrackPhotos = Number.isInteger(age) && age >= 18 && age <= 110 && (!account || !!readPhotoDates)
  const trackPhotos = canTrackPhotos && prefs.photos === true
  const [verifiedPhotos, setVerifiedPhotos] = useState<{
    id: string; reader?: ReadPhotoDates; dates: readonly string[]
  }>()
  useEffect(() => {
    if (!trackPhotos) {
      setVerifiedPhotos(undefined)
      return
    }
    return watchReminderHistory(async signal => {
      const dates = readPhotoDates ? await readPhotoDates(signal) : demoPhotoDates(id)
      return dates.every(validDate) ? [...dates] : undefined
    }, dates => setVerifiedPhotos(dates && { id, reader: readPhotoDates, dates }),
    readPhotoDates ? [photoDatesChanged] : [photoDatesChanged, 'storage'])
  }, [trackPhotos, id, readPhotoDates])
  const track = Number.isInteger(age) && age >= 18 && age <= 110 && !!(prefs.weight || prefs.measures)
  const [history, setHistory] = useState<{ id: string; remote?: Remote; journal: Journal }>()
  useEffect(() => {
    if (!track) {
      setHistory(undefined)
      return
    }
    return watchReminderHistory(async signal => {
      if (!remote) return readJournal(id)
      const { journal, view } = await remote({ type: 'readJournal' }, signal)
      if (!journal || view.status !== 'active' || view.snapshot?.profile.id !== id) throw new Error('Revisa tu sesión.')
      return journal
    }, journal => setHistory(journal && { id, remote, journal }),
    [remote ? 'homegym:account-journal' : 'homegym:journal'])
  }, [track, id, remote])
  useEffect(() => {
    const refresh = () => {
      if (document.hidden) return
      const current = clock()
      tick(previous => previous.date === current.date && previous.time === current.time ? previous : current)
    }
    const timer = setInterval(refresh, 5000)
    const reload = () => { if (!remote && !durable) select(loadPreferences(id)) }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('storage', reload)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('storage', reload)
    }
  }, [id, remote, durable])

  const next = useMemo(() => {
    if (!snapshot.active || prefs.weekly === false) return
    try { return nextWeek(snapshot) } catch { return undefined }
  }, [snapshot, prefs.weekly])

  const upcoming = useMemo(() => {
    const base: ReminderInput = { snapshot, enabled: true, now, mealTimes: {}, quietHours: prefs.quietHours }
    let input = base
    if (food?.status === 'ready') input = foodReminderInput({ ...base, mealTimes: prefs.mealTimes }, food)
    else if (food?.status === 'review' && food.plan.agenda.profileId === id) {
      const safe = food.plan.agenda.days.every(day =>
        day.meals.every(meal => meal.issues.every(issue => issue === 'missing-portions')))
      if (safe) input = { ...base, mealTimes: prefs.mealTimes, confirmedMeals: food.confirmedMeals }
    }
    const journal = track && history?.id === id && history.remote === remote ? { profileId: id, age, records: history.journal.records,
      weight: prefs.weight, measures: prefs.measures } : undefined
    const photos = trackPhotos && verifiedPhotos?.id === id && verifiedPhotos.reader === readPhotoDates
      ? { profileId: id, age, dates: verifiedPhotos.dates } : undefined
    return planReminders({ ...input, journal, ...(photos && { photos }), nextWeekReady: !!next })
      .filter(r => r.kind !== 'workout' || prefs.workout)
  }, [snapshot, food, prefs, now, id, next, track, history, age, remote, trackPhotos, verifiedPhotos, readPhotoDates])

  useEffect(() => {
    if (!native || !nativeLoaded) return
    let active = true
    const request = ask.current
    ask.current = false
    const update = prefs.background ? syncAndroid(id, upcoming, request, prefs.quietHours)
      : clearAndroid().then(() => 'off', () => 'error')
    void update.then(status => {
      if (!active) return
      warn(status === 'denied' ? 'Sin permiso de Android. Activa las notificaciones de HomeGym en Ajustes.' :
        status === 'error' ? 'No se pudieron programar los avisos de Android. Revisa los permisos y guarda de nuevo.' : '')
    })
    return () => { active = false }
  }, [id, prefs, prefs.background ? upcoming : null, resume, nativeLoaded])

  useEffect(() => {
    if (!nativeLoaded) return
    function deliver() {
      if (document.hidden) return
      const current = clock()
      const due = upcoming.filter(item => item.date === current.date && item.time === current.time)
      const fresh: string[] = []
      for (const item of due) {
        try {
          if (wasDelivered(item.key)) continue
          markDelivered(item.key)
          fresh.push(item.key)
        } catch {
          fail('No se pudo guardar el aviso en este dispositivo.')
        }
      }
      notify(previous => [...previous.filter(key => due.some(r => r.key === key)), ...fresh])
    }
    deliver()
    document.addEventListener('visibilitychange', deliver)
    return () => document.removeEventListener('visibilitychange', deliver)
  }, [upcoming, nativeLoaded])

  const invalidSilence = !!draft?.quietHours && draft.quietHours.start === draft.quietHours.end

  function toggle(slot: string, value?: string) {
    if (!draft) return
    const mealTimes = { ...draft.mealTimes }
    if (value === undefined) delete mealTimes[slot]
    else mealTimes[slot] = value
    edit({ ...draft, mealTimes })
  }

  return <>
    {warning && !draft && <p role="alert">{warning}</p>}
    {upcoming.filter(item => shown.includes(item.key)).map(item =>
      <p className="panel" role="status" key={item.key}>{item.title} · {item.body}</p>)}
    {home && nativeReadError && <button className="row" onClick={() => retryNativeRead(value => value + 1)}>
      Volver a leer los avisos guardados en Android
    </button>}
    {home && <button className="row" disabled={!nativeLoaded}
      onClick={() => { fail(''); revision.current = account?.settings.revision ?? 0; edit(prefs) }}>
      <Bell size={17} /> Mis recordatorios <ChevronRight size={18} />
    </button>}
    {draft && <Modal title="Mis recordatorios" close={() => { if (!saving) edit(undefined) }}>
      <p>{account && !native ? 'Tus horarios se guardan en tu cuenta. Los avisos aparecen con la app abierta y usan la hora de este equipo.' : native ? 'Los avisos usan la hora de este teléfono. Android puede retrasarlos para ahorrar batería.' :
        'Los avisos aparecen dentro de la demo mientras esté visible. Usan la hora de este dispositivo.'}</p>
      {warning && <p role="alert">{warning}</p>}
      <form onSubmit={async event => {
        event.preventDefault()
        if (saving || invalidSilence) return
        if (account) {
          busy(true)
          try {
            const { background: requested, ...preferences } = draft
            // Apagar los avisos del teléfono funciona incluso si falla la red.
            if (native && background && !requested) {
              enable(false)
              setBackground(id, false)
            }
            await account.save(revision.current, preferences)
            if (!mounted.current) return
            if (native && requested) {
              try {
                setBackground(id, true)
              } catch {
                fail('Se guardaron los horarios. No se pudo activar el aviso en este teléfono.')
                revision.current++
                return
              }
              ask.current = true
              enable(true)
              refreshNative(value => value + 1)
            }
            edit(undefined)
            fail('')
          } catch (error) {
            fail(error instanceof ReminderSaveUnconfirmed
              ? 'No pudimos confirmar los cambios. Vuelve a abrir los recordatorios para revisar los horarios guardados.'
              : 'No se guardaron los avisos. Revisa tu conexión y vuelve a abrir los recordatorios para consultar los cambios.')
          } finally { busy(false) }
          return
        }
        try {
          if (durable) {
            busy(true)
            await saveNativeDemoPreferences(id, draft)
            if (!mounted.current) return
          } else savePreferences(id, draft)
          ask.current = draft.background === true
          select({ ...draft })
          edit(undefined)
          fail('')
        } catch { fail('No se pudieron guardar los avisos. Revisa las horas y el almacenamiento.') }
        finally { if (durable) busy(false) }
      }}>
        <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        {native && <>
          <label className="row">
            <input type="checkbox" checked={!!draft.background}
              onChange={e => edit({ ...draft, background: e.target.checked })} />
            Avisos con la app cerrada
          </label>
          <small>Solo para este perfil en este teléfono. Los avisos externos no muestran datos personales ni platos.</small>
        </>}
        <label className="row">
          <input type="checkbox" checked={draft.workout} onChange={e => edit({ ...draft, workout: e.target.checked })} />
          Entrenamiento
        </label>
        <small>15 minutos antes de cada sesión.</small>
        <QuietHoursRow value={draft.quietHours} change={quietHours => {
          const next = { ...draft }
          if (quietHours) next.quietHours = quietHours
          else delete next.quietHours
          edit(next)
        }} />
        <label className="row">
          <input type="checkbox" checked={draft.weekly !== false}
            onChange={e => edit({ ...draft, weekly: e.target.checked })} />
          Cierre semanal
        </label>
        <small>Domingo a las 5:00 PM. Revisa el próximo plan en Progreso.</small>
        {age >= 18 && <>
          <label className="row">
            <input type="checkbox" checked={!!draft.weight} onChange={e => edit({ ...draft, weight: e.target.checked })} />
            Peso semanal
          </label>
          <small>Domingo a las 9:00 AM si aún no lo registraste esta semana.</small>
          <label className="row">
            <input type="checkbox" checked={!!draft.measures} onChange={e => edit({ ...draft, measures: e.target.checked })} />
            Medidas mensuales
          </label>
          <small>Primer domingo a las 9:15 AM si no tienes medidas de este mes.</small>
        </>}
        {canTrackPhotos && <>
          <label className="row">
            <input type="checkbox" checked={!!draft.photos} onChange={e => edit({ ...draft, photos: e.target.checked })} />
            Fotos mensuales
          </label>
          <small>Primer domingo del mes a las 9:30 AM.</small>
        </>}
        {slots.map((slot, i) => {
          const time = draft.mealTimes[slot]
          return <div key={slot}>
            <label className="row">
              <input type="checkbox" checked={time !== undefined}
                onChange={e => toggle(slot, e.target.checked ? ['08:00','10:30','13:00','16:30','19:00'][i] : undefined)} />
              {slot}
            </label>
            {time !== undefined && <TimeField label={'Hora de ' + slot.toLowerCase()}
              value={time} change={value => toggle(slot, value)} />}
          </div>
        })}
        {error && <p role="alert">{error}</p>}
        <button className="large primary" disabled={invalidSilence}>Guardar avisos</button>
        </fieldset>
      </form>
      <h3>Próximos avisos guardados</h3>
      {upcoming.length === 0 && <p>No tienes avisos pendientes esta semana.</p>}
      {upcoming.slice(0, 5).map(r =>
        <p key={r.key}>{label(r.date)} · {displayTime(r.time)} · {r.title} · {r.body}</p>)}
    </Modal>}
  </>
}
