import { nextWeek } from '../domain/next-week'
import { readJournal, type Journal } from '../progress/journal'
import { useEffect, useMemo, useRef, useState } from 'react'
import { clearAndroid, isAndroid, syncAndroid } from '../reminders/android'
import { Bell, ChevronRight } from 'lucide-react'
import type { Snapshot } from '../contracts'
import { slots } from '../food/catalog'
import type { FoodState } from '../integration/food'
import { foodReminderInput } from '../integration/food-reminders'
import { planReminders, type ReminderInput } from '../reminders'
import { loadPreferences, savePreferences, markDelivered, wasDelivered, type Preferences } from '../reminders/preferences'
import { Modal, iso, label } from './Shared'

function clock() {
  const now = new Date()
  return { date: iso(now), time: now.toTimeString().slice(0, 5) }
}

type Props = { snapshot: Snapshot; food?: FoodState; home: boolean }

export function ReminderPanel({ snapshot, food, home }: Props) {
  const id = snapshot.profile.id
  const [prefs, select] = useState(() => loadPreferences(id))
  const [draft, edit] = useState<Preferences>()
  const [now, tick] = useState(clock)
  const [error, fail] = useState('')
  const [warning, warn] = useState('')
  const ask = useRef(false)
  const [resume, refreshNative] = useState(0)
  useEffect(() => {
    if (!isAndroid()) return
    const refresh = () => { if (!document.hidden) refreshNative(value => value + 1) }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [])
  const [shown, notify] = useState<string[]>([])
  const age = snapshot.answers.age ?? 0
  const track = age >= 18 && !!(prefs.weight || prefs.measures)
  const [history, setHistory] = useState<{ id: string; journal: Journal }>()
  useEffect(() => {
    if (!track) return
    let revision = 0
    function reload() {
      const current = ++revision
      readJournal(id).then(journal => {
        if (current === revision) setHistory({ id, journal })
      }, () => {
        if (current === revision) setHistory(undefined)
      })
    }
    reload()
    window.addEventListener('homegym:journal', reload)
    window.addEventListener('focus', reload)
    return () => {
      revision++
      window.removeEventListener('homegym:journal', reload)
      window.removeEventListener('focus', reload)
    }
  }, [track, id])
  useEffect(() => {
    const refresh = () => {
      if (document.hidden) return
      const current = clock()
      tick(previous => previous.date === current.date && previous.time === current.time ? previous : current)
    }
    const timer = setInterval(refresh, 5000)
    const reload = () => select(loadPreferences(id))
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('storage', reload)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('storage', reload)
    }
  }, [id])

  const next = useMemo(() => {
    if (!snapshot.active || prefs.weekly === false) return
    try { return nextWeek(snapshot) } catch { return undefined }
  }, [snapshot, prefs.weekly])

  const upcoming = useMemo(() => {
    const base: ReminderInput = { snapshot, enabled: true, now, mealTimes: {} }
    let input = base
    if (food?.status === 'ready') input = foodReminderInput({ ...base, mealTimes: prefs.mealTimes }, food)
    else if (food?.status === 'review' && food.plan.agenda.profileId === id) {
      const safe = food.plan.agenda.days.every(day =>
        day.meals.every(meal => meal.issues.every(issue => issue === 'missing-portions')))
      if (safe) input = { ...base, mealTimes: prefs.mealTimes, confirmedMeals: food.confirmedMeals }
    }
    const journal = track && history?.id === id ? { profileId: id, age, records: history.journal.records,
      weight: prefs.weight, measures: prefs.measures } : undefined
    return planReminders({ ...input, journal, nextWeekReady: !!next }).filter(r => r.kind !== 'workout' || prefs.workout)
  }, [snapshot, food, prefs, now, id, next, track, history, age])

  useEffect(() => {
    if (!isAndroid()) return
    let active = true
    const request = ask.current
    ask.current = false
    const update = prefs.background ? syncAndroid(id, upcoming, request)
      : clearAndroid().then(() => 'off', () => 'error')
    void update.then(status => {
      if (!active) return
      warn(status === 'denied' ? 'Sin permiso de Android. Activa las notificaciones de HomeGym en Ajustes.' :
        status === 'error' ? 'No se pudieron programar los avisos de Android. Revisa los permisos y guarda de nuevo.' : '')
    })
    return () => { active = false }
  }, [id, prefs, prefs.background ? upcoming : null, resume])

  useEffect(() => {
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
  }, [upcoming])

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
    {home && <button className="row" onClick={() => { fail(''); edit(prefs) }}>
      <Bell size={17} /> Mis recordatorios <ChevronRight size={18} />
    </button>}
    {draft && <Modal title="Mis recordatorios" close={() => edit(undefined)}>
      <p>{isAndroid() ? 'Los avisos usan la hora de este teléfono. Android puede retrasarlos para ahorrar batería.' :
        'Los avisos aparecen dentro de la demo mientras esté visible. Usan la hora de este dispositivo.'}</p>
      {warning && <p role="alert">{warning}</p>}
      <form onSubmit={event => {
        event.preventDefault()
        try {
          savePreferences(id, draft)
          ask.current = draft.background === true
          select({ ...draft })
          edit(undefined)
          fail('')
        } catch { fail('No se pudieron guardar los avisos. Revisa las horas y el almacenamiento.') }
      }}>
        {isAndroid() && <>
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
        <label className="row">
          <input type="checkbox" checked={draft.weekly !== false}
            onChange={e => edit({ ...draft, weekly: e.target.checked })} />
          Cierre semanal
        </label>
        <small>Domingo a las 5:00 p. m. Revisa el próximo plan en Progreso.</small>
        {age >= 18 && <>
          <label className="row">
            <input type="checkbox" checked={!!draft.weight} onChange={e => edit({ ...draft, weight: e.target.checked })} />
            Peso semanal
          </label>
          <small>Domingo a las 9:00 a. m. si aún no lo registraste esta semana.</small>
          <label className="row">
            <input type="checkbox" checked={!!draft.measures} onChange={e => edit({ ...draft, measures: e.target.checked })} />
            Medidas mensuales
          </label>
          <small>Primer domingo a las 9:15 a. m. si no tienes medidas de este mes.</small>
        </>}
        {slots.map((slot, i) => {
          const time = draft.mealTimes[slot]
          return <div key={slot}>
            <label className="row">
              <input type="checkbox" checked={time !== undefined}
                onChange={e => toggle(slot, e.target.checked ? ['08:00','10:30','13:00','16:30','19:00'][i] : undefined)} />
              {slot}
            </label>
            {time !== undefined && <label>Hora de {slot.toLowerCase()}
              <input type="time" required value={time} onChange={e => toggle(slot, e.target.value)} />
            </label>}
          </div>
        })}
        {error && <p role="alert">{error}</p>}
        <button className="large primary">Guardar avisos</button>
      </form>
      <h3>Próximos avisos guardados</h3>
      {upcoming.length === 0 && <p>No tienes avisos pendientes esta semana.</p>}
      {upcoming.slice(0, 5).map(r =>
        <p key={r.key}>{label(r.date)} · {r.time} · {r.title} · {r.body}</p>)}
    </Modal>}
  </>
}
