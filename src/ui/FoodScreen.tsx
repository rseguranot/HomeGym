import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { Snapshot } from '../contracts'
import type { AccountView } from '../contracts/accounts'
import {
  loadFood,
  type FoodActivity,
  type FoodSource,
  type FoodState,
  type FoodChange,
  type ReadyFood,
} from '../integration/food'
import { weeklyFood } from '../integration/food-week'
import { menuDates, mondayOf, sundayOf } from '../food/calendar'
import { exclusionOptions, exclusionsOn } from '../food/catalog'
import { recipeGuide } from '../food/recipes'
import { menuRows } from '../integration/menu-rows'
import type { AccountTransport } from '../integration/sync'
import type { Exclusion, MealDraft } from '../food'
import { Modal, label, iso, local } from './Shared'
import { FoodDay } from './FoodDay'
import { DishPhoto } from './DishPhoto'
import { MealEditor } from './MealEditor'
import { FoodShopping, ShoppingPreview } from './FoodShopping'
import { HouseholdKitchen } from './HouseholdKitchen'
import { classifyAccountView } from './account-scope'
import { onPageResume } from './page-resume'
import './food-screen.css'

const errorText = (e: unknown) =>
  e instanceof Error ? e.message : 'No se pudo abrir el menú. Intenta otra vez.'

function accountFoodScope(account: AccountView) {
  const membership = classifyAccountView(account)
  const { snapshot } = account
  if (membership.kind !== 'confirmed' || !snapshot || account.email !== snapshot.profile.email ||
      (account.age !== undefined && account.age !== snapshot.answers.age)) return 'invalid'
  return JSON.stringify([membership.scope, snapshot.revision, snapshot.active?.monday, snapshot.active?.revision])
}

// Mantener una sola copia de la selección para Inicio y Alimentación.
// Una promesa tardía nunca debe sustituir el menú de otra cuenta.
export function useMeals(snapshot: Snapshot, account?: AccountView, preview = false, remote?: AccountTransport) {
  const transport = account ? remote : undefined
  const scope = account ? accountFoodScope(account) : undefined
  const demo = account ? undefined : snapshot
  const request = useMemo(
    () => ({ demo, scope, transport, preview, reads: 0, recheck: undefined as (() => void) | undefined }),
    [demo, scope, transport, preview],
  )
  const [attempt, setAttempt] = useState(0)
  const [state, set] = useState<{ request: typeof request; reads: number; food?: FoodState; error?: string }>()
  const load = useEffectEvent(async (activity?: FoodActivity) => {
    if (scope === 'invalid') throw new Error('Vuelve a entrar con el perfil activo de tu familia.')
    const source: FoodSource = account ? { mode: 'account', view: account } : { mode: 'demo', snapshot }
    return loadFood(source, transport, preview, activity)
  })
  useEffect(() => {
    const live = !!request.scope && !!request.transport && !request.preview
    let controller = new AbortController()
    let pending = false
    let reconnect = false
    let wake: (() => void) | undefined
    let visible = Promise.resolve()
    const activity: FoodActivity = {
      get signal() { return controller.signal },
      whenVisible: () => visible,
    }
    function suspend() {
      if (controller.signal.aborted) return
      visible = new Promise(resolve => { wake = resolve })
      controller.abort()
      pending = reconnect = false
    }
    function read() {
      const { signal } = controller
      if (signal.aborted || pending) return
      pending = true
      reconnect = false
      const reads = ++request.reads
      const current = () => !signal.aborted && !reconnect
      void load(live ? activity : undefined).then(
        food => { if (current()) set({ request, reads, food }) },
        e => { if (current()) set({ request, reads, error: errorText(e) }) },
      ).finally(() => {
        if (signal.aborted) return
        pending = false
        if (reconnect && !document.hidden) read()
      })
    }
    if (live && document.hidden) suspend()
    else read()
    if (!live) return () => controller.abort()
    request.recheck = () => {
      if (pending) reconnect = true
      else read()
    }
    // pagehide también cubre navegadores que conservan la pantalla en caché
    // sin avisar del cambio de visibilidad. La red sola no reanuda el diario.
    window.addEventListener('pagehide', suspend)
    const stop = onPageResume(event => {
      if (document.hidden) return suspend()
      if (controller.signal.aborted && (event.type === 'pageshow' || event.type === 'visibilitychange')) {
        controller = new AbortController()
        wake?.()
        wake = undefined
      }
      if (event.type === 'online') request.recheck?.()
      else read()
    })
    return () => {
      controller.abort()
      wake?.()
      request.recheck = undefined
      window.removeEventListener('pagehide', suspend)
      stop()
    }
  }, [request, attempt])
  return {
    food: state?.request === request ? state.food : undefined,
    error: state?.request === request ? state.error : undefined,
    refresh: () => {
      set(undefined)
      setAttempt((x) => x + 1)
    },
    saved: (food: FoodState) => {
      // Si la red volvió mientras el editor guardaba, su copia puede incluir
      // pendientes ya enviados o faltar en la última lectura. Reconciliar ambas.
      if (request.recheck && state?.reads !== request.reads) return request.recheck()
      set(previous => previous?.request === request ? { ...previous, food } : previous)
    },
  }
}

export function mealRows(food: FoodState, date: string) {
  return menuRows(food.plan, date, food.status === 'ready' ? food.diary : undefined)
}

type Props = ReturnType<typeof useMeals> & {
  account?: AccountView
  remote?: AccountTransport
  date: string
  select: (date: string) => void
}
type Panel =
  | { kind: 'add' }
  | { kind: 'dish'; id: string }
  | { kind: 'editor'; draft: MealDraft; editing: boolean; food: ReadyFood }
  | { kind: 'shop' | 'household' | 'next' | 'exclude' }
type Change = (action: FoodChange) => Promise<void>

function editorFood(original: ReadyFood, current: ReadyFood) {
  const before = original.plan.agenda
  const after = current.plan.agenda
  // Una edición de una copia local nunca se convierte en una edición del servidor.
  return original.offline && !original.pending.length && !current.offline && before.profileId === after.profileId &&
    before.householdId === after.householdId && before.monday === after.monday && before.revision === after.revision &&
    original.inventory.revision === current.inventory.revision && original.diary.revision === current.diary.revision
    ? current : original
}

const preferenceDate = (date: string) =>
  local(date).toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' })

function ExclusionList({ rules, date, busy, change }: {
  rules: readonly Exclusion[]
  date: string
  busy: boolean
  change?: Change
}) {
  const { active, scheduled, expired } = exclusionsOn(rules, date)
  function rows(items: Exclusion[], action: string) {
    return items.map(rule => {
      const kind = rule.kind === 'dish' ? 'Plato' : 'Ingrediente'
      const from = preferenceDate(rule.from)
      const duration = rule.duration === 'week'
        ? 'Del ' + from + ' al ' + preferenceDate(sundayOf(rule.from))
        : 'No me gusta · Desde el ' + from
      const id = [rule.kind, rule.name, rule.from, rule.duration].join('/')
      const content = (
        <span>
          {change && action + ' '}{rule.name}
          <small>{kind} · {duration}</small>
        </span>
      )
      return change ? (
        <button type="button" className="row" key={id} disabled={busy}
          onClick={() => void change({ type: 'allow', rule })}>
          {content}
        </button>
      ) : <div className="row" key={id}>{content}</div>
    })
  }
  return (
    <section aria-label="Exclusiones del menú">
      <h3>Exclusiones del menú</h3>
      <p>Para el {preferenceDate(date)} · {active.length} {active.length === 1 ? 'activa' : 'activas'}</p>
      {rows(active, 'Volver a incluir')}
      {scheduled.length > 0 && (
        <>
          <h3>Programadas</h3>
          {rows(scheduled, 'Cancelar exclusión de')}
        </>
      )}
      {expired.length > 0 && (
        <details>
          <summary>Pausas terminadas ({expired.length})</summary>
          <p>Ya se pueden sugerir de nuevo si las demás preferencias lo permiten.</p>
          {rows(expired, 'Quitar pausa anterior de')}
        </details>
      )}
      {rules.length > 0 && (
        <p>{change
          ? 'Al quitar una exclusión, se recalculan las sugerencias y las compras de esas fechas. Tus registros y las demás restricciones se mantienen.'
          : 'Confirma las porciones para modificar estas preferencias.'}</p>
      )}
    </section>
  )
}

type ExclusionProps = { date: string; busy: boolean; change: Change }

function ExclusionActions({ date, kind, name, busy, change }: ExclusionProps & Pick<Exclusion, 'kind' | 'name'>) {
  function exclude(duration: Exclusion['duration']) {
    if (name) void change({ type: 'exclude', rule: { kind, name, from: date, duration } })
  }
  return (
    <>
      <p>{kind === 'dish'
        ? 'Se excluirá solo este plato. Sus ingredientes podrán aparecer en otras recetas.'
        : 'Se excluirán todas las recetas que lleven este ingrediente.'}</p>
      <p>Desde el {preferenceDate(date)}. Lo que registraste se conserva.</p>
      <button type="button" className="large secondary" disabled={!name || busy} onClick={() => exclude('week')}>
        Esta semana no
      </button>
      <small>Hasta el domingo {preferenceDate(sundayOf(date))}, inclusive.</small>
      <button type="button" className="large secondary" disabled={!name || busy} onClick={() => exclude('permanent')}>
        No me gusta
      </button>
      <small>Hasta que lo vuelvas a incluir en «Porciones y preferencias».</small>
    </>
  )
}

function ExclusionPicker({ food, date, busy, change }: ExclusionProps & { food: ReadyFood }) {
  const [kind, setKind] = useState<Exclusion['kind']>('ingredient')
  const [name, setName] = useState('')
  const options = useMemo(() => exclusionOptions(food.plan.profile, date), [food, date])
  return (
    <>
      <label>
        Dejar de sugerir
        <select value={kind} disabled={busy} onChange={event => {
          setKind(event.target.value === 'ingredient' ? 'ingredient' : 'dish')
          setName('')
        }}>
          <option value="ingredient">Un ingrediente</option>
          <option value="dish">Un plato completo</option>
        </select>
      </label>
      <label>
        {kind === 'ingredient' ? 'Ingrediente' : 'Plato'}
        <select value={name} disabled={busy} onChange={event => setName(event.target.value)}>
          <option value="">Selecciona una opción</option>
          {options[kind].map(item => <option key={item}>{item}</option>)}
        </select>
      </label>
      <ExclusionActions date={date} kind={kind} name={name} busy={busy} change={change} />
    </>
  )
}

function Portions({ initial, busy, change }: { initial: number; busy: boolean; change: Change }) {
  const [value, set] = useState(String(initial || 1))
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void change({ type: 'portions', portions: Number(value) })
      }}
    >
      <label>
        Porciones por persona
        <input
          type="number"
          inputMode="decimal"
          min="0.001"
          step="0.001"
          max="100"
          required
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <p>
        Usaremos esta cantidad para calcular tus compras. Puedes ajustar cada plato por separado.
      </p>
      <button className="large primary" disabled={busy}>
        {initial === 0 ? (busy ? 'Guardando porciones…' : 'Confirmar porciones') : 'Actualizar porciones'}
      </button>
    </form>
  )
}

function pendingNote({ mode, scope }: FoodState['conflicts'][number], monday: string) {
  if (scope.monday < monday) {
    const action = mode === 'remove' ? 'eliminación' : mode === 'edit' ? 'corrección' : 'comida'
    return `Esta ${action} corresponde a un menú anterior. Queda fuera del total y no se enviará con la nueva semana.`
  }
  if (mode === 'remove')
    return 'La eliminación quedó en pausa. Comprueba la versión actual en el diario antes de volver a eliminarla.'
  if (mode === 'edit')
    return 'Esta corrección quedó fuera del total. Comprueba si la comida sigue en el diario antes de volver a editarla.'
  return 'Esta copia local queda fuera del total. Revisa el menú y el diario antes de volver a registrar la comida.'
}

export function FoodScreen({ food, error, saved, refresh, account, remote, date, select }: Props) {
  const [panel, open] = useState<Panel | null>(null)
  const [problem, report] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (food?.status !== 'ready' || food.offline) return
    open(current => {
      if (current?.kind !== 'editor') return current
      const next = editorFood(current.food, food)
      return next === current.food ? current : { ...current, food: next }
    })
  }, [food])
  const close = () => {
    open(null)
    report('')
  }
  if (!food)
    return (
      <div className="panel" role="status">
        {error ?? 'Abriendo tu menú…'}
        {error && (
          <button className="row" onClick={refresh}>
            Volver a intentar
          </button>
        )}
      </div>
    )
  const { agenda, period, exclusions } = food.plan
  const { monday } = agenda
  const rows = mealRows(food, date)
  const dates = menuDates(period)
  const months = Array.from(new Set(agenda.days.map((d) => d.date.slice(0, 7))))
  const periodId = 'month' in period ? period.month : String(period.days)
  const day = food.status === 'ready' && rows ? food.day(date) : undefined
  function update(next: FoodState) {
    saved(next)
    const range = menuDates(next.plan.period)
    if (!range.includes(date)) select(range.includes(monday) ? monday : range[0])
    close()
  }
  const change: Change = async (action) => {
    if (busy) return
    setBusy(true)
    report('')
    try {
      const next = await food.change(action)
      if (food.status === 'review' && panel && next.status === 'ready') {
        saved(next)
        if (panel.kind === 'add') open({ kind: 'editor', draft: next.draft(dayId), editing: false, food: next })
      } else {
        update(next)
        if (food.status === 'review') window.scrollTo(0, 0)
      }
    } catch (e) {
      report(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const dayId = rows?.find((m) => !m.done)?.id ?? rows?.[0]?.id ?? ''
  const edit = (draft: MealDraft, editing = false) => {
    // La revisión y el guardado deben usar la misma copia del diario.
    if (food.status === 'ready') open({ kind: 'editor', draft, editing, food })
  }
  const add = () => {
    if (food.status !== 'ready') {
      open({ kind: 'add' })
      return
    }
    const draft = food.draft(dayId)
    if (day?.pending.length) edit(draft)
    else edit({ ...draft, source: 'text', title: '', ingredients: [], id: crypto.randomUUID() })
  }
  const issue = problem && (
    <div role="alert">
      {problem}
      <button
        className="row"
        onClick={() => {
          close()
          refresh()
        }}
      >
        Recargar menú
      </button>
    </div>
  )
  const portions = (
    <Portions initial={food.plan.profile?.portions ?? 0} busy={busy} change={change} />
  )
  return (
    <>
      {food.offline && <p role="status">{food.status === 'ready' && food.allowOfflineSave
        ? 'Sin conexión. Puedes confirmar comidas nuevas, corregirlas o eliminarlas. Los cambios se sincronizarán cuando vuelva la red.'
        : 'Sin conexión. Solo puedes consultar las comidas guardadas en este dispositivo.'}</p>}
      {food.status === 'ready' && food.pending.length > 0 && (
        <p role="status">Pendientes de sincronizar en este dispositivo · {food.pending.length}</p>
      )}
      {food.status === 'ready' && food.pending.map(item => item.mode === 'remove' && (
        <details className="panel" key={item.key}>
          <summary>Eliminación pendiente · {item.meal.title}</summary>
          <p>{label(item.meal.date)} · {item.meal.slot} · {item.meal.estimatedKcal} kcal estimadas</p>
          {item.localOnly && !food.allowOfflineSave ? <p>Revisa primero los cambios en conflicto.</p> : item.localOnly ? (
            <button className="row" disabled={busy} onClick={async () => {
              setBusy(true)
              try { update(await food.undoRemoval(item.key)) }
              catch (error) { report(errorText(error)) }
              finally { setBusy(false) }
            }}>Deshacer eliminación</button>
          ) : <p>Falta comprobar si tu cuenta recibió la eliminación. Vuelve a conectarte para verificarla.</p>}
        </details>
      ))}
      {food.conflicts.map(item => (
        <details className="panel" key={item.key}>
          <summary>Revisar pendiente · {item.meal.title}</summary>
          <p>{pendingNote(item, monday)}</p>
          <p>{label(item.meal.date)} · {item.meal.slot} · {item.meal.portions} porciones · {item.meal.estimatedKcal} kcal estimadas</p>
          {item.meal.ingredients.map((part, i) => <p key={i}>{part.ingredient} · {part.quantity} {part.unit}</p>)}
          <details>
            <summary>Descartar copia pendiente</summary>
            <p>Se borrará esta copia de este dispositivo. El diario de tu cuenta se conservará.</p>
            <button className="row" disabled={busy} onClick={async () => {
              setBusy(true)
              try { update(await food.dismissPending(item.key)) }
              catch (error) { report(errorText(error)) }
              finally { setBusy(false) }
            }}>Confirmar descarte local</button>
          </details>
        </details>
      ))}
      {rows ? (
        <FoodDay
          meals={rows}
          busy={busy}
          onMeal={(id) => open({ kind: 'dish', id })}
          onAdd={add}
          onShop={() => open({ kind: 'shop' })}
        />
      ) : (
        <div className="panel">
          <h2>Sin menú para esta fecha</h2>
          <button
            className="large secondary"
            onClick={() => select(dates.includes(monday) ? monday : dates[0])}
          >
            Volver al menú
          </button>
        </div>
      )}
      {!panel && issue}
      {day && day.entries.length > 0 && (
        <section className="panel" aria-label="Diario de comidas">
          <div className="eyebrow">Lo que comiste</div>
          <h3>{day.estimatedKcal.toLocaleString('es-DO')} kcal estimadas</h3>
          {day.entries.map((entry) => (
            <button className="row" key={entry.id} onClick={() => edit(entry, true)}>
              {entry.slot} · {entry.title}
              {food.status === 'ready' && food.pending.some(item => item.meal.id === entry.id) && ' · Pendiente'}
              <ChevronRight size={18} />
            </button>
          ))}
        </section>
      )}
      <section className="panel food-settings">
        {food.status === 'review' ? (
          <>
            <h2>Confirma tus porciones</h2>
            {!panel && portions}
            {exclusions.length > 0 && <ExclusionList rules={exclusions} date={date} busy={busy} />}
          </>
        ) : (
          <>
            <label>
              Período del menú
              <select
                disabled={busy}
                value={periodId}
                onChange={(e) => {
                  const v = e.target.value
                  void change({
                    type: 'period',
                    period:
                      v === '7' || v === '14'
                        ? { start: monday, days: v === '7' ? 7 : 14 }
                        : { month: v },
                  })
                }}
              >
                <option value="7">7 días</option>
                <option value="14">14 días</option>
                {months.map((month) => (
                  <option value={month} key={month}>
                    Mes completo ·{' '}
                    {local(month + '-01').toLocaleDateString('es', {
                      month: 'long',
                      year: 'numeric',
                    })}
                  </option>
                ))}
              </select>
            </label>
            <p>
              Del {label(dates[0])} al {label(dates.at(-1)!)}.
            </p>
            <details>
              <summary>Porciones y preferencias</summary>
              {portions}
              <ExclusionList rules={exclusions} date={date} busy={busy} change={change} />
              {rows && (
                <button type="button" className="row" disabled={busy} onClick={() => open({ kind: 'exclude' })}>
                  Excluir plato o ingrediente
                  <ChevronRight size={18} />
                </button>
              )}
            </details>
            <button className="row" onClick={() => open({ kind: 'next' })}>
              Ver próxima semana
              <ChevronRight size={18} />
            </button>
            <details>
              <summary>Resumen de la semana del {label(monday)}</summary>
              <p>{weeklyFood(food, iso(new Date())).feedback}</p>
            </details>
          </>
        )}
      </section>
      {panel && food.status === 'review' && (
        <Modal title="Confirma tus porciones" close={close}>
          {portions}
          {issue}
        </Modal>
      )}
      {food.status === 'ready' && panel && (
        <>
          {panel.kind === 'exclude' && (
            <Modal title="Excluir del menú" close={close}>
              <ExclusionPicker food={food} date={date} busy={busy} change={change} />
              {issue}
            </Modal>
          )}
          {panel.kind === 'dish' && (
            <Dish
              food={food}
              date={date}
              id={panel.id}
              close={close}
              change={change}
              busy={busy}
              edit={edit}
            >
              {issue}
            </Dish>
          )}
          {panel.kind === 'editor' && (
            <MealEditor
              food={panel.food}
              connected={!food.offline}
              draft={panel.draft}
              editing={panel.editing}
              onSaved={update}
              close={close}
            />
          )}
          {panel.kind === 'shop' && (
            <FoodShopping
              food={food}
              onSaved={saved}
              close={close}
              onHousehold={account && remote ? () => open({ kind: 'household' }) : undefined}
            />
          )}
          {panel.kind === 'household' && account && remote && (
            <HouseholdKitchen food={food} account={account} remote={remote} close={close} />
          )}
          {panel.kind === 'next' && <NextWeek food={food} close={close} />}
        </>
      )}
    </>
  )
}

function NextWeek({ food, close }: { food: ReadyFood; close: () => void }) {
  let next
  try {
    next = food.nextWeek()
  } catch (e) {
    return (
      <Modal title="Próxima semana" close={close}>
        <p role="alert">{errorText(e)}</p>
      </Modal>
    )
  }
  return (
    <Modal title="Próxima semana" close={close}>
      <p>Vista previa. Tu plan y tu lista de compras siguen igual.</p>
      {next.days.map((d) => (
        <details key={d.date}>
          <summary>{label(d.date)}</summary>
          {d.meals.map((m) => (
            <p key={m.id}>
              {m.slot} · {m.title}
            </p>
          ))}
        </details>
      ))}
      <ShoppingPreview items={next.purchases.general} />
    </Modal>
  )
}

function Dish({
  food,
  date,
  id,
  edit,
  close,
  busy,
  change,
  children,
}: {
  food: ReadyFood
  date: string
  id: string
  edit: (draft: MealDraft, editing?: boolean) => void
  close: () => void
  busy: boolean
  change: Change
  children: React.ReactNode
}) {
  const [mode, setMode] = useState<'recipe' | 'replace' | 'adjust' | 'exclude'>('recipe')
  const draft = food.draft(id)
  const [portions, setPortions] = useState(String(draft.portions))
  const [selection, choose] = useState('')
  const [ingredient, avoid] = useState('')
  const guide = recipeGuide(draft.title, draft.portions, draft.ingredients.map(item => item.ingredient))
  const alternatives = food.alternatives(id)
  const entries = food.day(date).entries.filter((entry) => entry.slot === draft.slot)
  return (
    <Modal title={draft.title} close={close}>
      <div className="recipe-body">
        <div className="eyebrow">
          {draft.slot} · {label(date)}
        </div>
        {mode === 'recipe' && (
          <>
            <DishPhoto className="recipe-photo" title={draft.title} />
            {entries.map((entry) => (
              <button key={entry.id} className="row" onClick={() => edit(entry, true)}>
                Editar registro · {entry.title}
                <ChevronRight />
              </button>
            ))}
            {!entries.length && (
              <button className="large primary" onClick={() => edit(draft)}>
                Registrar comida
                <ChevronRight />
              </button>
            )}
            <button className="large secondary" onClick={() => setMode('replace')}>
              Cambiar plato
            </button>
            <div className="tools">
              <button onClick={() => setMode('adjust')}>Ajustar porción</button>
              <button onClick={() => setMode('exclude')}>Preferencias</button>
            </div>
            <h3>
              Ingredientes · {draft.portions} {draft.portions === 1 ? 'porción' : 'porciones'}
            </h3>
            {draft.ingredients.map((item) => (
              <div className="row" key={item.ingredient}>
                <span>{item.ingredient}</span>
                <b>
                  {item.quantity} {item.unit}
                </b>
              </div>
            ))}
            {guide && (
              <>
                <h3>Preparación</h3>
                <p>
                  {guide.minutes} min · {guide.difficulty} · Sin contar la cocción previa
                </p>
                <ol>
                  {guide.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </>
            )}
            <p>Foto ilustrativa. Las cantidades son de prueba.</p>
          </>
        )}
        {mode === 'replace' &&
          (alternatives.length ? (
            <>
              <label>
                Nuevo plato
                <select value={selection} onChange={(e) => choose(e.target.value)}>
                  <option value="">Elige otro plato</option>
                  {alternatives.map((item) => (
                    <option key={item.title}>{item.title}</option>
                  ))}
                </select>
              </label>
              <p>
                {alternatives.find((item) => item.title === selection)?.ingredients.join(' · ')}
              </p>
              <button
                className="large primary"
                disabled={!selection || busy}
                onClick={() => void change({ type: 'replace', mealId: id, title: selection })}
              >
                Guardar cambio
              </button>
            </>
          ) : (
            <p>No hay otros platos compatibles para esta comida.</p>
          ))}
        {mode === 'adjust' && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void change({ type: 'portion', mealId: id, portions: Number(portions) })
            }}
          >
            <label>
              Porciones para este plato
              <input
                type="number"
                min="0.001"
                max="100"
                step="0.001"
                required
                value={portions}
                onChange={(e) => setPortions(e.target.value)}
              />
            </label>
            <button className="large primary" disabled={busy}>
              Guardar porción
            </button>
          </form>
        )}
        {mode === 'exclude' && (
          <>
            <label>
              Dejar de sugerir
              <select value={ingredient} disabled={busy} onChange={(e) => avoid(e.target.value)}>
                <option value="">El plato completo</option>
                {draft.ingredients.map((item) => (
                  <option key={item.ingredient}>{item.ingredient}</option>
                ))}
              </select>
            </label>
            <ExclusionActions
              kind={ingredient ? 'ingredient' : 'dish'}
              name={ingredient || draft.title}
              date={date}
              busy={busy}
              change={change}
            />
          </>
        )}
        {mode !== 'recipe' && (
          <button className="row" disabled={busy} onClick={() => setMode('recipe')}>
            Volver a la receta
          </button>
        )}
        {children}
      </div>
    </Modal>
  )
}
