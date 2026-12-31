import { TimeField } from './ReminderTime'
import { displayTime } from '../domain/display-time'
import { BodyJournal } from './BodyJournal'
import { ExerciseLibrary } from './ExerciseLibrary'
import { NextWeek } from './NextWeek'
import { RecoveryControl } from './RecoveryControl'
import type { Recovery } from '../domain/recovery'
import type { WeekChange } from '../data/planner'
import { DemoFamily, MedalCase } from './DemoFamily'
import { DemoProgressPhotos } from './DemoProgressPhotos'
import { foodComment } from '../integration/food-week'
import { foodLine } from './weekSummary'
import { BreakControl } from './BreakControl'
import { ReminderPanel, type ReadPhotoDates } from './ReminderPanel'
import { pausedOn } from '../domain/breaks'
import type { Today } from '../training'
import { LocalCoach } from './LocalCoach'
import { lazy, Suspense, useState } from 'react'
import {
  ArrowRight,
  CalendarDays,
  ChartNoAxesColumn,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Dumbbell,
  House,
  MessageCircleMore,
  UsersRound,
  Utensils,
} from 'lucide-react'
import {
  weekdays,
  type Snapshot,
  type Plan,
  type Action,
  type Coach,
  type Page,
} from '../contracts'
import { planner } from '../data/planner'
import { Training, WeeklyActivity } from './Training'
import type { AccountCommand, AccountResult, AccountView } from '../contracts/accounts'
import { Modal, Portrait, iso, local, label } from './Shared'
import { DishPhoto } from './DishPhoto'
import { FoodScreen, useMeals, mealRows } from './FoodScreen'
const LabCoach = import.meta.env.MODE === 'lab' ? lazy(() => import('./LabCoach').then(
  ({ LabCoach }) => ({ default: LabCoach }),
)) : null

type Base = { snapshot: Snapshot; plan: Plan; coach: Coach }
type PreviewProps = Base & { apply: (action: Action) => Promise<void>; busy: boolean }

export function Preview({ snapshot, plan, coach, apply, busy }: PreviewProps) {
  const [mode, open] = useState<'workout' | 'coach' | null>(null)
  const sessions = plan.days.filter((d) => d.workout)
  const [index, select] = useState(0)
  const [time, setTime] = useState('')
  const [suggest, setSuggest] = useState(false)
  const [problem, setProblem] = useState('')
  const day = mode === 'workout' ? sessions[index] : plan.days[index]
  const meal = day?.meals[0]
  const options = meal ? planner.alternatives(snapshot, meal) : []
  const [choice, choose] = useState(0)
  function pick(i: number) {
    select(i)
    setTime(sessions[i]?.workout?.time ?? '')
    setSuggest(false)
    choose(0)
  }
  function close() {
    open(null)
    pick(0)
    setProblem('')
  }
  async function submit(action: Action) {
    try {
      await apply(action)
      close()
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Intenta nuevamente.')
    }
  }
  return (
    <section className="preview">
      <p className="eyebrow">Propuesta de {coach} · Simulación</p>
      <h1>
        Tu primera <em>semana</em>
      </h1>
      <p>{plan.reason}</p>
      <section className="tools">
        <button
          onClick={() => {
            pick(0)
            open('workout')
          }}
        >
          <Clock3 size={18} />
          Hacer ajustes
        </button>
        <button
          onClick={() => {
            pick(0)
            open('coach')
          }}
        >
          <MessageCircleMore size={18} />
          Hablar con mi coach
        </button>
      </section>
      {plan.days.map((d) => (
        <article className="day" key={d.date} data-testid="day">
          <div className="eyebrow">{label(d.date)}</div>
          <h3>
            {d.workout?.title ?? 'Descanso'} {d.workout && <time>{displayTime(d.workout.time)}</time>}
          </h3>
          <details>
            <summary>Desayuno · {d.meals[0].title}</summary>
            {d.meals.slice(1).map((m) => (
              <p key={m.id}>
                {m.slot} · {m.title}
              </p>
            ))}
          </details>
        </article>
      ))}
      <div className="accept">
        <button
          className="large primary"
          disabled={busy}
          onClick={() => void submit({ type: 'accept' })}
        >
          Aceptar mi plan <ArrowRight />
        </button>
      </div>
      {mode && (
        <Modal title={mode === 'workout' ? 'Ajustar horario' : coach + ' · Demo'} close={close}>
          <label>
            Día
            <select value={index} onChange={(e) => pick(Number(e.target.value))}>
              {(mode === 'workout' ? sessions : plan.days).map((d, i) => (
                <option key={d.date} value={i}>
                  {label(d.date)}
                </option>
              ))}
            </select>
          </label>
          {mode === 'workout' ? (
            <>
              <p>
                {day.workout!.title} · {day.workout!.minutes} min
              </p>
              <TimeField label="Nueva hora" value={time} change={setTime} />
              <button
                className="large primary"
                disabled={busy || !time}
                onClick={() =>
                  void submit({ type: 'reschedule', workoutId: day.workout!.id, time })
                }
              >
                Guardar horario
              </button>
            </>
          ) : (
            <>
              <p>Tu desayuno es {meal.title.toLowerCase()}. ¿Probamos otra opción?</p>
              {!suggest ? (
                <button className="large primary" onClick={() => setSuggest(true)}>
                  Cambiar desayuno
                </button>
              ) : options.length ? (
                <>
                  <label>
                    Te propongo
                    <select value={choice} onChange={(e) => choose(Number(e.target.value))}>
                      {options.map((m, i) => (
                        <option key={m.title} value={i}>
                          {m.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p>{options[choice].ingredients.join(' · ')}</p>
                  <button
                    className="large primary"
                    disabled={busy}
                    onClick={() =>
                      void submit({
                        type: 'replace',
                        mealId: meal.id,
                        title: options[choice].title,
                      })
                    }
                  >
                    Confirmar cambio
                  </button>
                </>
              ) : (
                <p>No hay otra opción compatible con tu perfil de prueba.</p>
              )}
            </>
          )}
          {problem && <p role="alert">{problem}</p>}
        </Modal>
      )}
    </section>
  )
}

const tabs = [House, Dumbbell, Utensils, ChartNoAxesColumn, UsersRound]
const pages: Page[] = ['Inicio', 'Entrenamiento', 'Alimentación', 'Progreso', 'Familia']
function Calendar({
  date,
  onSelect,
  plan,
}: {
  date: string
  onSelect: (date: string) => void
  plan: Plan
}) {
  const [month, setMonth] = useState<Date | null>(null)
  const d = local(date)
  const first = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7), 12)
  const start = month ?? first
  const count = month ? new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate() : 7
  function move(n: number) {
    if (month) setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1, 12))
    else onSelect(iso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * n, 12)))
  }
  const nav = (
    <header className="dates">
      <button aria-label="Anterior" className="icon" onClick={() => move(-1)}>
        <ChevronLeft />
      </button>
      <button onClick={() => setMonth(new Date(d.getFullYear(), d.getMonth(), 1, 12))}>
        <CalendarDays size={16} />
        {(month ?? d).toLocaleDateString('es', { month: 'long', year: 'numeric' })}
      </button>
      <button aria-label="Siguiente" className="icon" onClick={() => move(1)}>
        <ChevronRight />
      </button>
    </header>
  )
  const grid = (
    <div className="week">
      {month && weekdays.map((w) => <b key={w}>{w.slice(0, 2)}</b>)}
      {Array.from({ length: count }, (_, i) => {
        const cell = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12),
          key = iso(cell)
        return (
          <button
            key={key}
            aria-label={label(key)}
            aria-pressed={date === key}
            style={
              month && i === 0 ? { gridColumnStart: 1 + ((start.getDay() + 6) % 7) } : undefined
            }
            className={plan.days.some((x) => x.date === key && x.workout) ? 'has' : ''}
            onClick={() => {
              onSelect(key)
              setMonth(null)
            }}
          >
            {!month && <b>{'LMXJVSD'[i]}</b>}
            {cell.getDate()}
          </button>
        )
      })}
    </div>
  )
  return (
    <section className="calendar">
      {!month && (
        <>
          {nav}
          {grid}
        </>
      )}
      {month && (
        <Modal title="Calendario" close={() => setMonth(null)}>
          {nav}
          {grid}
          <button
            className="large secondary"
            onClick={() => {
              onSelect(plan.monday)
              setMonth(null)
            }}
          >
            Volver a mi plan
          </button>
        </Modal>
      )}
    </section>
  )
}

export function Dashboard({
  snapshot,
  plan,
  coach,
  family,
  archive,
  journalRemote,
  photos,
  readPhotoDates,
  advance,
  recover,
  account,
  apply,
  busy,
}: PreviewProps & { family?: import('react').ReactNode; account?: AccountView
  archive?: import('react').ReactNode
  photos?: import('react').ReactNode
  readPhotoDates?: ReadPhotoDates
  journalRemote?: (cmd: AccountCommand, signal?: AbortSignal) => Promise<AccountResult>
  advance?: (action: WeekChange) => Promise<void>; recover?: (action: Recovery) => Promise<void> }) {
  const [date, setDate] = useState(() =>
    plan.days.some((d) => d.date === iso(new Date())) ? iso(new Date()) : plan.monday,
  )
  const [page, setPage] = useState<Page>('Inicio')
  const [request, setRequest] = useState<{ key: string; options: Today; sequence: number }>()
  const [chat, show] = useState(false)
  const day = plan.days.find((d) => d.date === date)
  const meals = useMeals(snapshot, account, false, journalRemote)
  const rows = meals.food ? mealRows(meals.food, date) : undefined
  const mealCount = page === 'Progreso' ? foodLine(plan, meals.food, meals.error) : ''
  const mealComment = page === 'Progreso' && meals.food?.status === 'ready'
    ? foodComment(plan, meals.food, iso(new Date())) : ''
  const paused = pausedOn(snapshot.trainingBreaks, date)
  const planned = plan.days.filter((item) => item.workout).length
  const w = day?.workout
  const name = snapshot.profile.name
  const sessionKey = JSON.stringify([snapshot.profile.id, plan.revision, date, w?.id])
  const proposal = request?.key === sessionKey ? request : undefined
  function select(next: string) {
    if (next !== date) {
      setRequest(undefined)
      setDate(next)
    }
  }
  function go(next: Page, options?: Today) {
    setRequest(previous => options ? { key: sessionKey, options, sequence: (previous?.sequence ?? 0) + 1 } : undefined)
    setPage(next)
    show(false)
    window.scrollTo(0, 0)
  }
  return (
    <section className={page === 'Alimentación' ? 'dash food-view' : 'dash'}>
      {page === 'Inicio' ? (
        <div className="hero">
          <Portrait coach={coach} />
          <h1>
            Hola, <br />
            {name}
          </h1>
          <p className="kicker">
            {w ? 'Tu entrenamiento está listo' : paused ? 'Descanso programado' : day ? 'Tu día de descanso' : 'Consulta tu semana'}
          </p>
        </div>
      ) : (
        <h1>{page}</h1>
      )}
      {pages.indexOf(page) < 3 && <Calendar date={date} onSelect={select} plan={plan} />}
      {pages.indexOf(page) < 2 && (
        <BreakControl key={date} date={date} snapshot={snapshot} apply={apply} busy={busy} />
      )}
      {(!account || journalRemote) && recover && pages.indexOf(page) < 2 && (
        <RecoveryControl key={date + ':' + snapshot.revision} snapshot={snapshot} date={date}
          remote={account ? journalRemote : undefined} apply={recover} select={select} busy={busy} />
      )}
      {(!account || journalRemote) && <ReminderPanel remote={account ? journalRemote : undefined}
        readPhotoDates={account ? readPhotoDates : undefined}
        key={plan.profileId} snapshot={snapshot} food={meals.food} home={page === 'Inicio'} />}
      {!day && paused && pages.indexOf(page) < 2 && (
        <div className="panel">
          <h2>Descanso programado</h2>
          <p>Ese día queda libre de entrenamiento. Tu horario habitual se mantiene.</p>
          <button className="large secondary" onClick={() => select(plan.monday)}>Ver mi semana</button>
        </div>
      )}
      {!day && !paused && pages.indexOf(page) < 2 && !(page === 'Inicio' && rows) && (
        <div className="panel">
          <h2>Sin plan para esta fecha</h2>
          <button className="large secondary" onClick={() => select(plan.monday)}>
            Ver mi semana
          </button>
        </div>
      )}
      {day && page === 'Inicio' && (
        <button className={'workout ' + (w ? '' : 'rest')} onClick={() => go('Entrenamiento')}>
          {w && (
            <img
              alt=""
              src={'/media/plancha-' + (coach === 'Leo' ? 'leo' : 'sofia') + '.webp'}
              onError={(e) => (e.currentTarget.hidden = true)}
            />
          )}
          <h2>{w?.title ?? 'Descanso'}</h2>
          {w && (
            <span>
              <Clock3 size={17} />
              {w.minutes} min · {displayTime(w.time)}
            </span>
          )}
          <strong className="primary">
            {w ? 'Ver rutina' : 'Ver semana'} <ChevronRight size={19} />
          </strong>
        </button>
      )}
      {page === 'Inicio' &&
        (rows ?? day?.meals)?.map((m) => (
          <button key={m.id} className="meal" onClick={() => go('Alimentación')}>
            <DishPhoto title={m.title} className="meal-photo" />
            <span>
              <b>
                <Utensils size={16} /> {m.slot}
                {'done' in m && m.done ? ' · Registrada' : ''}
              </b>
              {m.title}
              {'serving' in m && m.serving && ' · ' + m.serving}
            </span>
            <ChevronRight size={18} />
          </button>
        ))}
      {page === 'Entrenamiento' && <ExerciseLibrary answers={snapshot.answers} />}
      {page === 'Entrenamiento' && day && (
        <div className="panel">
          <h2>{w?.title ?? (paused ? 'Descanso programado' : 'Día de descanso')}</h2>
          {w ? (
            <Training
              key={JSON.stringify([sessionKey, proposal?.sequence])}
              request={proposal?.options}
              discardRequest={proposal ? () => setRequest(undefined) : undefined}
              remote={account ? journalRemote : undefined}
              snapshot={snapshot}
              account={account}
              date={date}
              workout={w}
            />
          ) : (
            plan.days
              .filter((d) => d.workout)
              .map((d) => (
                <button key={d.date} className="row" onClick={() => select(d.date)}>
                  {label(d.date)} · {displayTime(d.workout!.time)}
                  <ChevronRight />
                </button>
              ))
          )}
        </div>
      )}
      {!day && page === 'Inicio' && rows && (
        <button className="panel" onClick={() => go('Alimentación')}>
          Ver menú de {label(date)} <ChevronRight />
        </button>
      )}
      {page === 'Alimentación' && (
        <FoodScreen key={date} {...meals} account={account} remote={journalRemote} date={date} select={select} />
      )}
      {page === 'Progreso' && (
        <div className="panel">
          <p className="eyebrow">Semana del {label(plan.monday)}</p>
          <h2>{planned === 1 ? '1 sesión prevista' : planned + ' sesiones previstas'}</h2>
          <WeeklyActivity remote={account ? journalRemote : undefined} plan={plan} mealsText={meals.food || meals.error
            ? [mealCount, mealComment].filter(Boolean).join('. ') : undefined}>
            {advance && <NextWeek remote={journalRemote} snapshot={snapshot} account={account} food={meals.food} busy={busy} apply={advance} />}
          </WeeklyActivity>
          {archive}
          {!account && <MedalCase snapshot={snapshot} personal />}
          <h2>Alimentación</h2>
          <p>{mealCount}</p>
          {mealComment && <p>{mealComment}</p>}
          <small>Cada comida del día cuenta una sola vez, aunque agregues varios platos.</small>
          {(!account || journalRemote) && snapshot.answers.age !== undefined &&
            <BodyJournal key={plan.profileId} profileId={plan.profileId} age={snapshot.answers.age}
              snapshot={snapshot} accountUnit={account?.weightUnit} remote={account ? journalRemote : undefined} />}
          {photos ?? (!account && (snapshot.answers.age ?? 0) >= 18 &&
            <DemoProgressPhotos profileId={plan.profileId} key={'photos:' + plan.profileId} />)}
        </div>
      )}
      {page === 'Familia' &&
        (family ?? (!account && <DemoFamily key={plan.profileId} plan={plan} snapshot={snapshot} />))}
      <button className="chat" aria-label={'Hablar con ' + coach} onClick={() => show(true)}>
        <MessageCircleMore />
      </button>
      {chat && (
        <Modal title={coach + ' · Demo'} close={() => show(false)}>
          {!account && <LocalCoach snapshot={snapshot} review={options => go('Entrenamiento', options)} breaks={snapshot.trainingBreaks} minutes={snapshot.answers.minutes} key={plan.profileId} plan={plan} date={date} meals={meals} age={snapshot.answers.age} />}
          <p>{plan.reason}</p>
          {account && LabCoach && <Suspense fallback={<p role="status">Cargando el coach…</p>}><LabCoach
            key={JSON.stringify([sessionKey, snapshot.revision])}
            routine={{
              profileId: snapshot.profile.id, date, revision: snapshot.revision, workoutId: w?.id,
              review: options => go('Entrenamiento', options),
            }}
          /></Suspense>}
          <button className="row" onClick={() => go('Entrenamiento')}>
            Consultar entrenamiento <ChevronRight />
          </button>
          <button className="row" onClick={() => go('Alimentación')}>
            Ver menú <ChevronRight />
          </button>
        </Modal>
      )}
      <nav>
        {pages.map((item, i) => {
          const Icon = tabs[i]
          return (
            <button
              key={item}
              aria-label={item}
              aria-current={item === page ? 'page' : undefined}
              onClick={() => go(item)}
            >
              <Icon size={21} />
              {item}
            </button>
          )
        })}
      </nav>
    </section>
  )
}
