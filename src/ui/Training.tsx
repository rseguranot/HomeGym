import { displayTime } from '../domain/display-time'
import { holdUpdates } from '../updates/guard'
import { ListenWeek } from './ListenWeek'
import type { WeeklyResult } from '../contracts/workout'
import { fetchWeeklyResults, useTrainingWeek, trainingLine, useWeeklyFeedback, type Remote } from './weekSummary'
import { combinedWeek } from '../progress/local-week'
import { useEffect, useRef, useState } from 'react'
import { choices, type Plan, type Snapshot, type Workout } from '../contracts'
import { AccountRejection, type AccountView } from '../contracts/accounts'
import { beginDeviceWorkout } from '../integration/device-workout'
import { prepareWorkout } from '../integration/prepare'
import { trainingStore, type Command, type Today, type Session } from '../training'
import { SessionPlayer } from './SessionPlayer'
import { iso, label } from './Shared'
import { shorterToday } from '../training/time-suggestion'
import { planner } from '../data/planner'

type Device = Awaited<ReturnType<typeof beginDeviceWorkout>>

export function Training({
  snapshot,
  account,
  remote,
  date,
  workout,
  request,
  discardRequest,
}: {
  discardRequest?: () => void
  request?: Today
  snapshot: Snapshot
  account?: AccountView
  remote?: Remote
  date: string
  workout: Workout
}) {
  const profileId = snapshot.profile.id
  const synced = useWeeklyFeedback(snapshot.active!, account ? remote : undefined)
  const [recent, confirmed] = useState<WeeklyResult>()
  const match = (row: WeeklyResult) => row.profileId === profileId &&
    row.workoutId === workout.id && row.scheduledDate === date
  const result = recent ?? synced?.find(match)
  const [saved, save] = useState<Session | null>()
  function sameLocalResult(row: WeeklyResult) {
    return saved?.mode.type === 'finished' && saved.revision === row.revision &&
      saved.mode.endedAtMs === row.endedAtMs && saved.activeMs === row.activeMs &&
      saved.sets.reduce((sum, set) => sum + (set.corrected ?? set.coached), 0) === row.recordedReps
  }
  const [minutes, duration] = useState(String(request?.minutes ?? workout.minutes))
  const [focus, setFocus] = useState(request?.focus)
  const [suggested, suggest] = useState<number>()
  const [location, place] = useState(snapshot.answers.location)
  const [equipment, equip] = useState([...(request?.equipment ?? snapshot.answers.equipment ?? [])])
  const [error, fail] = useState('')
  const [notice, notify] = useState('')
  const [busy, setBusy] = useState(false)
  const [session, render] = useState<Session>()
  const dialog = useRef<HTMLDialogElement>(null)
  const player = useRef<Device | null>(null)
  const opening = useRef(false)
  const releaseUpdate = useRef<() => void>(undefined)
  const alive = useRef(false)
  const issue = () =>
    fail('No pudimos guardar la sesión. Revisa el espacio disponible y vuelve a abrirla.')
  useEffect(() => {
    alive.current = true
    let ignore = false
    void trainingStore.read(profileId, workout.id).then((value) => {
      if (!ignore) save(value)
    }, issue)
    return () => {
      alive.current = false
      ignore = true
      const release = releaseUpdate.current
      void player.current?.close().catch(() => {}).finally(release)
    }
  }, [profileId, workout.id])
  useEffect(() => {
    if (saved !== null || date !== iso(new Date())) return
    let active = true
    void trainingStore.finished(profileId).then(history => {
      if (active) suggest(shorterToday(profileId, workout, history, Date.now()))
    }).catch(() => { /* Un historial no disponible no impide entrenar. */ })
    return () => { active = false }
  }, [saved, profileId, workout, date])
  const today = { minutes: Number(minutes), location, equipment, focus }
  let preview = saved?.plan
  if (saved === null) {
    try {
      preview = prepareWorkout(snapshot, profileId, date, today)
    } catch {
      /* Se valida antes de abrir. */
    }
  }
  // El bloqueo de inicio ya está tomado. Otra instalación pudo terminar
  // la rutina mientras la vista previa permanecía abierta.
  async function checkAccount() {
    if (!remote || !snapshot.active) throw new Error('No pudimos verificar la rutina. Recarga la cuenta.')
    let rows: WeeklyResult[]
    try {
      const key = 'hg-training-device:' + profileId
      let device = localStorage.getItem(key)
      if (!device) {
        device = crypto.randomUUID()
        localStorage.setItem(key, device)
      }
      rows = await fetchWeeklyResults(snapshot.active, remote, {
        type: 'reserveWorkout', starting: true, scheduledDate: date, revision: snapshot.active.revision, workoutId: workout.id, device,
      })
    } catch (reason) {
      // Una sesión ya iniciada sigue disponible si se pierde la red.
      if (saved && alive.current && (reason instanceof TypeError ||
          (reason instanceof DOMException && reason.name === 'TimeoutError'))) return
      if (reason instanceof AccountRejection && reason.status === 409 &&
          reason.message.startsWith('Ya hay una sesión')) throw reason
      if (reason instanceof Error && reason.message.startsWith('El calendario cambió')) throw reason
      throw new Error('No pudimos verificar la rutina. Revisa la conexión y vuelve a intentarlo.')
    }
    if (!alive.current) throw new Error('La sesión cambió.')
    const closure = rows.find(match)
    if (closure && !sameLocalResult(closure)) {
      confirmed(closure)
      throw new Error('La rutina ya terminó.')
    }
  }
  async function begin() {
    if (opening.current || player.current || !preview || (result && !sameLocalResult(result))) return
    opening.current = true
    const release = holdUpdates()
    releaseUpdate.current = release
    setBusy(true)
    fail('')
    notify('')
    try {
      const device = await beginDeviceWorkout({
        ...(account
          ? ({ mode: 'account', view: account, checkCalendar: checkAccount } as const)
          : ({ mode: 'demo', snapshot, profileId, checkCalendar: async () => {
            const current = await planner.restore()
            if (current?.profile.id !== profileId ||
                current.active?.days.find(day => day.date === date)?.workout?.id !== workout.id) {
              throw new Error('El calendario cambió. Recarga para ver la sesión actual.')
            }
          } } as const)),
        deviceId: 'local',
        date,
        today: saved ? undefined : today,
        render,
        onError: issue,
        onVoiceNotice: notify,
      })
      if (!alive.current) {
        await device.close()
        return
      }
      player.current = device
      window.dispatchEvent(new Event('homegym:training-started'))
      render(device.session)
      dialog.current!.showModal()
      dialog.current!.scrollTop = 0
    } catch (reason) {
      if (player.current) await player.current.close().catch(() => {})
      player.current = null
      fail(
        reason instanceof Error && /^(Ya hay|El calendario cambió|No pudimos verificar la rutina)/.test(reason.message)
          ? reason.message
          : 'No se pudo abrir la sesión. Revisa tu perfil y el almacenamiento local.',
      )
    } finally {
      if (!player.current) release()
      opening.current = false
      setBusy(false)
    }
  }
  async function exit() {
    const device = player.current
    if (!device) return
    player.current = null
    const release = releaseUpdate.current
    setBusy(true)
    try {
      save(await device.close())
    } catch {
      issue()
    } finally {
      release?.()
      dialog.current?.close()
      render(undefined)
      setBusy(false)
    }
  }
  function command(action: Command) {
    void player.current?.command(action).catch(issue)
  }
  if (account && !session && result && !sameLocalResult(result)) {
    const seconds = Math.floor(result.activeMs / 1000)
    return <>
      <small>Resultado sincronizado</small>
      <p className="row">{result.complete ? 'Completada' : 'Cierre anticipado'} · {result.recordedReps} repeticiones</p>
      <p>Tiempo con descansos · {Math.floor(seconds / 60)} min {seconds % 60} s</p>
    </>
  }
  if (account && synced === undefined) return <p role="status">Consultando sesiones…</p>
  const exercises = new Set(
    preview?.blocks.flatMap((block) => block.kind === 'work' ? [block.exercise]
      : block.kind === 'hold' ? [block.exercise + ' · por tiempo'] : []),
  )
  return (
    <>
      <p>
        {preview?.minutes ?? workout.minutes} minutos · {displayTime(workout.time)} ·{' '}
        {preview?.location ?? location}
      </p>
      {preview?.focus && <p>{preview.title}</p>}
      {focus && saved === null && <button className="row" type="button" disabled={busy} onClick={() => {
        setFocus(undefined)
        duration(String(workout.minutes))
        equip([...(snapshot.answers.equipment ?? [])])
        place(snapshot.answers.location)
        discardRequest?.()
      }}>Volver a la rutina original</button>}
      {workout.gentle && preview && preview.minutes > 1 &&
        <p>Más descanso · 24 s de ejercicio y 36 s de descanso</p>}
      {[...exercises].map((name, i) => (
        <p className="row" key={name}>
          {i + 1}. {name}
        </p>
      ))}
      {saved === null && suggested && preview && date === iso(new Date()) &&
        (preview.minutes === workout.minutes || preview.minutes === suggested) && <>
          <p>En dos sesiones recientes me dijiste que te faltó tiempo. ¿Probamos una versión corta hoy?</p>
          <button type="button" className="row" disabled={busy} onClick={() =>
            duration(String(preview.minutes === suggested ? workout.minutes : suggested))}>
            {preview.minutes === suggested ? 'Volver a ' + workout.minutes + ' minutos' :
              'Probar ' + suggested + ' minutos solo hoy'}
          </button>
        </>}
      {saved === null && (
        <details>
          <summary className="row">Ajustar solo esta sesión</summary>
          <fieldset>
            <legend>Zona de trabajo</legend>
            {(['piernas', 'abdomen', 'superior'] as const).map(zone =>
              <button type="button" key={zone} className="row" aria-pressed={focus === zone}
                onClick={() => setFocus(focus === zone ? undefined : zone)}>
                {zone === 'superior' ? 'Tren superior' : zone === 'piernas' ? 'Piernas' : 'Abdomen'}
              </button>)}
          </fieldset>
          <label>
            Minutos disponibles
            <input
              type="number"
              min={1}
              max={workout.minutes}
              value={minutes}
              onChange={(e) => duration(e.target.value)}
            />
          </label>
          <label>
            Lugar
            <select
              value={location}
              onChange={(e) => {
                place(e.target.value)
                if (e.target.value === 'Casa') equip((old) => old.filter((x) => x !== 'Máquinas'))
              }}
            >
              {choices.location.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>Equipo disponible</legend>
            {choices.equipment
              .filter((x) => x !== 'Máquinas' || location === 'Gimnasio')
              .map((item) => (
                <label key={item}>
                  <input
                    type="checkbox"
                    checked={
                      equipment.includes(item) || (!equipment.length && item === 'Sin equipo')
                    }
                    onChange={(e) =>
                      equip(
                        item === 'Sin equipo'
                          ? [item]
                          : e.target.checked
                            ? [...equipment.filter((x) => x !== 'Sin equipo'), item]
                            : equipment.filter((x) => x !== item),
                      )
                    }
                  />
                  {item}
                </label>
              ))}
          </fieldset>
        </details>
      )}
      {saved === null && !preview && (
        <p role="alert">Elige entre 1 y {workout.minutes} minutos y revisa el equipo.{focus && ' Si esa zona no es compatible con tus restricciones, elige otra.'}</p>
      )}
      {error && !player.current && <p role="alert">{error}</p>}
      <button className="large primary" disabled={!preview || busy} onClick={() => void begin()}>
        {saved?.mode.type === 'finished'
          ? 'Ver resultado'
          : saved
            ? 'Abrir sesión'
            : 'Empezar entrenamiento'}
      </button>
      <small>
        Demostración · Conteo guiado con audio local. Puedes corregir las repeticiones durante el
        descanso.
      </small>
      <dialog
        ref={dialog}
        aria-label="Entrenamiento guiado"
        className="session-dialog"
        onCancel={(e) => {
          e.preventDefault()
          void exit()
        }}
      >
        {session && player.current && (
          <SessionPlayer
            device={player.current}
            session={session}
            command={command}
            exit={() => void exit()}
            error={error}
            notice={notice}
          />
        )}
      </dialog>
    </>
  )
}

export function WeeklyActivity({ plan, mealsText, children, remote }: {
  plan: Plan; mealsText?: string; children?: React.ReactNode; remote?: Remote
}) {
  const { sessions, error } = useTrainingWeek(plan)
  const synced = useWeeklyFeedback(plan, remote)
  if (error && (!remote || synced === null)) return <><p role="alert">{error}</p>{children}</>
  if ((!sessions && !error) || synced === undefined) return <p>Consultando sesiones…</p>
  const { summary, rows } = combinedWeek(plan, sessions ?? [], synced ?? [])
  const source = error ? 'Solo pudimos revisar las sesiones sincronizadas.'
    : synced === null ? 'No pudimos consultar tu cuenta. Solo se muestran las sesiones de este dispositivo.'
    : remote ? 'Sesiones de este dispositivo y de tu cuenta' : 'En este dispositivo'
  const seconds = Math.floor(summary.activeMs / 1000)
  const minutePart = Math.floor(seconds / 60)
  const secondPart = seconds % 60
  const spoken = [
    'Semana del ' + label(plan.monday),
    remote ? source : undefined,
    trainingLine(summary),
    summary.percent === null ? '' : summary.percent + ' por ciento del plan, ' + summary.partial + ' con cierre anticipado',
    seconds ? 'Tiempo con descansos, ' + minutePart + (minutePart === 1 ? ' minuto y ' : ' minutos y ') +
      secondPart + (secondPart === 1 ? ' segundo' : ' segundos') : '',
    summary.feedback,
    mealsText,
  ].filter(Boolean).join('. ')
  return (
    <>
      <small role={error || synced === null ? "alert" : undefined}>{source}</small>
      <p>{trainingLine(summary)}</p>
      {summary.percent !== null && <p className="row">
        {summary.percent} % del plan · {summary.partial} con cierre anticipado
      </p>}
      {seconds > 0 && <p>Tiempo con descansos · {Math.floor(seconds / 60)} min {seconds % 60} s</p>}
      <p>{summary.feedback}</p>
      {mealsText && <ListenWeek key={plan.profileId + ':' + spoken} text={spoken} />}
      {plan.days.some(day => day.pausedWorkout) && (
        <small>Los descansos programados quedan fuera del cálculo. Tu historial se conserva.</small>
      )}
      {!rows.length && <p>Aún no hay entrenamientos registrados.</p>}
      {rows.map(row => (
        <p key={row.date} className="row">
          {label(row.date)} ·{' '}
          {row.status === 'finished'
            ? (row.complete ? 'Completada' : 'Cierre anticipado') + ' · ' + row.recordedReps + ' repeticiones'
            : row.status === 'closing' ? 'Pendiente de valoración' : 'En curso'}
        </p>
      ))}
      {children}
    </>
  )
}
