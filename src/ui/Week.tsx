import { useState } from 'react'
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
import type { AccountView } from '../contracts/accounts'
import { Modal, Portrait, iso, local, label } from './Shared'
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
            {d.workout?.title ?? 'Descanso'} {d.workout && <time>{d.workout.time}</time>}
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
              <label>
                Nueva hora
                <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
              </label>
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
// Posiciones en la lámina privada de 4 por 4. El filtrado por alergias cambia el orden del menú.
const breakfastTiles = [
  'Huevos con tomate',
  'Quinua con manzana',
  'Yogur con durazno',
  'Arepa con palta',
  'Tostadas con nueces',
  'Arroz con pera y canela',
  'Tortilla de garbanzo',
  'Chía con mango',
  'Camote con frijoles',
  'Amaranto con papaya',
  'Manzana con nueces',
]
function MealPhoto({ title }: { title: string }) {
  const tile = breakfastTiles.indexOf(title)
  if (tile < 0) return null
  return (
    <span className="meal-photo">
      <img
        key={title}
        className="breakfast"
        style={{
          transform: 'translate(-' + (tile % 4) * 25 + '%, -' + Math.floor(tile / 4) * 25 + '%)',
        }}
        src="/media/desayunos.webp"
        alt=""
        onError={(e) => (e.currentTarget.hidden = true)}
      />
    </span>
  )
}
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
  account,
}: Base & { family?: import('react').ReactNode; account?: AccountView }) {
  const [date, select] = useState(() =>
    plan.days.some((d) => d.date === iso(new Date())) ? iso(new Date()) : plan.monday,
  )
  const [page, setPage] = useState<Page>('Inicio')
  const [chat, show] = useState(false)
  const day = plan.days.find((d) => d.date === date)
  const w = day?.workout
  const name = snapshot.profile.name
  function go(next: Page) {
    setPage(next)
    show(false)
    window.scrollTo(0, 0)
  }
  return (
    <section className="dash">
      {page === 'Inicio' ? (
        <div className="hero">
          <Portrait coach={coach} />
          <h1>
            Hola, <br />
            {name}
          </h1>
          <p className="kicker">
            {w ? 'Tu entrenamiento está listo' : day ? 'Tu día de descanso' : 'Consulta tu semana'}
          </p>
        </div>
      ) : (
        <h1>{page}</h1>
      )}
      {pages.indexOf(page) < 3 && <Calendar date={date} onSelect={select} plan={plan} />}
      {!day && pages.indexOf(page) < 3 && (
        <div className="panel">
          <h2>Sin plan para esta fecha</h2>
          <button className="large secondary" onClick={() => select(plan.monday)}>
            Ver mi semana
          </button>
        </div>
      )}
      {day && page === 'Inicio' && (
        <>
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
                {w.minutes} min · {w.time}
              </span>
            )}
            <strong className="primary">
              {w ? 'Ver rutina' : 'Ver semana'} <ChevronRight size={19} />
            </strong>
          </button>
          {day.meals.map((m) => (
            <button key={m.id} className="meal" onClick={() => go('Alimentación')}>
              <MealPhoto title={m.title} />
              <span>
                <b>
                  <Utensils size={16} /> {m.slot}
                </b>
                {m.title}
              </span>
              <ChevronRight size={18} />
            </button>
          ))}
        </>
      )}
      {page === 'Entrenamiento' && day && (
        <div className="panel">
          <h2>{w?.title ?? 'Día de descanso'}</h2>
          {w ? (
            <Training
              key={JSON.stringify([snapshot.profile.id, w.id])}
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
                  {label(d.date)} · {d.workout!.time}
                  <ChevronRight />
                </button>
              ))
          )}
        </div>
      )}
      {page === 'Alimentación' &&
        day &&
        day.meals.map((m) => (
          <div className="panel" key={m.id}>
            <div className="eyebrow">{m.slot}</div>
            <h3>{m.title}</h3>
            <p>{m.ingredients.join(', ')}</p>
          </div>
        ))}
      {page === 'Progreso' && (
        <div className="panel">
          <p className="eyebrow">Semana del {label(plan.monday)}</p>
          <h2>{plan.days.filter((d) => d.workout).length} sesiones previstas</h2>
          <WeeklyActivity plan={plan} />
        </div>
      )}
      {page === 'Familia' &&
        (family ?? (
          <div className="panel">
            <h2>{name}</h2>
            <p>
              Perfil de prueba en este equipo. Las invitaciones familiares están en el laboratorio
              de cuentas.
            </p>
          </div>
        ))}
      <button className="chat" aria-label={'Hablar con ' + coach} onClick={() => show(true)}>
        <MessageCircleMore />
      </button>
      {chat && (
        <Modal title={coach + ' · Demo'} close={() => show(false)}>
          <p>{plan.reason}</p>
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
