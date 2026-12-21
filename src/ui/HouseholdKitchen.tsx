import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { AccountRejection, type AccountView } from '../contracts/accounts'
import type { KitchenCommand, KitchenResult, KitchenShare, KitchenTurn } from '../contracts/kitchen'
import { menuWeek, type Amount, type Menu } from '../food'
import { menuDates, type MenuPeriod } from '../food/calendar'
import type { ReadyFood } from '../integration/food'
import { kitchenShare } from '../integration/kitchen'
import type { AccountTransport } from '../integration/sync'
import { label, local, Modal } from './Shared'
import { onPageResume } from './page-resume'
import './household-kitchen.css'

type Props = { food: ReadyFood; account: AccountView; remote: AccountTransport; close: () => void }
type Combined = NonNullable<KitchenResult['combined']>
type Permission = Extract<KitchenCommand, { type: 'shareKitchen' }>
type Member = { id: string; name: string }
type Household = { name: string; members: Member[]; kitchen: KitchenResult; current: boolean }
class KitchenScopeError extends Error {}
class KitchenPermissionUnconfirmed extends Error {}

function permissionSnapshot(share: KitchenShare | null) {
  // Las capas de transporte pueden reordenar las propiedades, no los turnos ni las porciones.
  return JSON.stringify(share, (_key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    const object = value as Record<string, unknown>
    return Object.fromEntries(Object.keys(object).sort().map(key => [key, object[key]]))
  })
}

const dates = new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'short', year: 'numeric' })
const numbers = new Intl.NumberFormat('es-DO', { maximumSignificantDigits: 12 })
const turnId = ({ date, slot }: KitchenTurn) => date + '/' + slot

function amount({ unit }: Amount, value: number) {
  return numbers.format(value) + ' ' + (unit === 'unidad' && value !== 1 ? 'unidades' : unit)
}

function stockItems(items?: readonly Amount[]) {
  return items?.map(({ ingredient, quantity, unit }) => ({ ingredient, quantity, unit }))
}

function periodLabel(period: MenuPeriod) {
  const days = menuDates(period)
  const range = dates.formatRange(local(days[0]), local(days[days.length - 1]))
  return ('month' in period ? 'Mes completo' : period.days + ' días') + ' · ' + range
}

function household(view: AccountView, food: ReadyFood) {
  const { profileId, householdId, monday, revision } = food.plan.agenda
  const { family, snapshot } = view
  const home = family?.households.find((h) => h.id === householdId)
  const active = snapshot?.active
  if (
    view.status !== 'active' ||
    !family ||
    !home ||
    snapshot?.profile.id !== profileId ||
    active?.profileId !== profileId ||
    active.monday !== monday ||
    active.revision !== revision ||
    food.inventory.stock.householdId !== householdId
  )
    throw new KitchenScopeError()
  const members = family.members.filter((m) => m.householdId === householdId)
  if (!members.some((m) => m.id === profileId && m.role === view.role)) throw new KitchenScopeError()
  return { name: home.name, members: members.map(({ id, name }) => ({ id, name })) }
}

// Un permiso anterior puede seguir vigente aunque el titular haya editado su menú local.
function currentMenu(food: ReadyFood, share: KitchenShare) {
  const content = (s: KitchenShare) =>
    JSON.stringify([
      s.householdId,
      s.monday,
      s.planRevision,
      s.portions,
      s.meals.map((m) => [m.id, m.title, m.portions]),
      s.exclusions.map((e) => [e.kind, e.name, e.from, e.duration]),
      s.intolerances,
      s.professionalAvoid,
    ])
  try {
    const period = share.period ?? { start: share.monday, days: 7 }
    const visible = kitchenShare(food, { ...share, period })
    return content(visible) === content(share)
  } catch {
    return false
  }
}

function Agreement({
  food,
  home,
  submit,
  cancel,
}: {
  food: ReadyFood
  home: Household
  submit: (command: Permission) => void
  cancel: () => void
}) {
  const { share, revision } = home.kitchen
  const { agenda, menu, period } = food.plan
  const [people, setPeople] = useState(share?.profileIds ?? [agenda.profileId])
  const [date, setDate] = useState(menu.days[0].date)
  const [turns, setTurns] = useState(() => {
    const selection = new Map<string, string>()
    for (const turn of share?.shared ?? []) selection.set(turnId(turn), 'shared')
    for (const turn of share?.absences ?? []) selection.set(turnId(turn), 'absent')
    return selection
  })
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')
  const day = menu.days.find((d) => d.date === date)!
  // Al cambiar de período solo se conservan los turnos de las fechas que coinciden.
  const shared: KitchenTurn[] = []
  const absences: KitchenTurn[] = []
  const counts = new Map<string, number>()
  for (const day of menu.days) {
    for (const dish of day.dishes) {
      const turn = { date: day.date, slot: dish.slot }
      const choice = turns.get(turnId(turn))
      if (!choice || choice === 'individual') continue
      if (choice === 'shared') shared.push(turn)
      else absences.push(turn)
      counts.set(day.date, (counts.get(day.date) ?? 0) + 1)
    }
  }
  function change() {
    setConfirmed(false)
    setError('')
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!confirmed) return
    try {
      const proposal = kitchenShare(food, { period, profileIds: people, shared, absences })
      submit({ type: 'shareKitchen', revision, share: proposal })
    } catch {
      setError(
        'Revisa tu menú y las porciones antes de compartir. Vuelve a abrir la compra si cambió tu cuenta.',
      )
    }
  }
  return (
    <form onSubmit={save} aria-label="Permiso de compras">
      <fieldset>
        <legend>¿Quiénes compran juntos? · {people.length} de 5</legend>
        <p>
          Tu cuenta ya está incluida. Elige al menos a otra persona del hogar. Todos deben confirmar
          el mismo grupo y período.
        </p>
        {home.members
          .filter((m) => m.id !== agenda.profileId)
          .map(({ id, name }) => (
            <label className="questionnaire-option" key={id}>
              <input
                type="checkbox"
                checked={people.includes(id)}
                disabled={people.length >= 5 && !people.includes(id)}
                onChange={(event) => {
                  setPeople(event.target.checked ? [...people, id] : people.filter((p) => p !== id))
                  change()
                }}
              />
              <span>{name}</span>
            </label>
          ))}
      </fieldset>
      <details>
        <summary>
          Turnos compartidos ({shared.length}) y ausencias ({absences.length})
        </summary>
        <p>
          Las comidas individuales también cuentan para la compra. Una ausencia quita tu porción de
          ese turno.
        </p>
        <label>
          Fecha de cocina
          <select value={date} onChange={(event) => setDate(event.target.value)}>
            {menu.days.map((d) => (
              <option key={d.date} value={d.date}>
                {label(d.date)}
                {counts.has(d.date) && ' · ' + counts.get(d.date)}
              </option>
            ))}
          </select>
        </label>
        {day.dishes.map(({ slot }) => {
          const id = turnId({ date, slot })
          return (
            <label key={slot} className="row">
              {slot}
              <select
                value={turns.get(id) ?? 'individual'}
                onChange={(event) => {
                  setTurns(new Map(turns).set(id, event.target.value))
                  change()
                }}
              >
                <option value="individual">Individual</option>
                <option value="shared">Compartir</option>
                <option value="absent">Ausencia</option>
              </select>
            </label>
          )
        })}
        <p>
          Elige «Compartir» para cocinar con quienes elijan el mismo turno. El número junto a la
          fecha indica cuántos turnos cambiaste.
        </p>
      </details>
      <p>
        HomeGym usa tus platos, porciones y restricciones para calcular la compra. El grupo ve los
        totales y las preparaciones en común. Tu diario y tus restricciones siguen privados.
      </p>
      {share && <p>Al confirmar, este permiso reemplazará al anterior.</p>}
      <label className="questionnaire-option">
        <input
          type="checkbox"
          required
          checked={confirmed}
          disabled={people.length < 2}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        <span>Autorizo la compra conjunta para este grupo y período.</span>
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="large primary" type="submit" disabled={!confirmed}>
        Confirmar permiso
      </button>
      <button className="large secondary" type="button" onClick={cancel}>
        Cancelar
      </button>
    </form>
  )
}

function JointList({ combined, menu }: { combined: Combined; menu: Menu }) {
  const {
    cooking,
    shopping: { general, freshWeeks },
  } = combined
  const [week, setWeek] = useState('')
  const items = [...(freshWeeks.find((w) => w.monday === week)?.items ?? general)].sort((a, b) =>
    a.ingredient.localeCompare(b.ingredient, 'es'),
  )
  return (
    <section aria-label="Lista conjunta">
      <h3>Lista conjunta</h3>
      <p>
        Los frescos ya están en el total. Se descuentan tu despensa y las compras marcadas en este
        dispositivo.
      </p>
      {cooking.length > 0 && (
        <details>
          <summary>Preparaciones de tus turnos ({cooking.length})</summary>
          {cooking.map((dish) => (
            <div key={turnId(dish)} className="row">
              <span>
                {label(dish.date)} · {dish.slot}
                <br />
                {dish.title}
              </span>
              <span>
                {dish.cooking === 'shared' ? 'En común' : 'Por separado'}
                <br />
                {numbers.format(dish.portions)} {dish.portions === 1 ? 'porción' : 'porciones'}
              </span>
            </div>
          ))}
        </details>
      )}
      <label>
        Vista de compras
        <select value={week} onChange={(event) => setWeek(event.target.value)}>
          <option value="">Lista general</option>
          <optgroup label="Frescos por semana">
            {freshWeeks.map((w) => {
              const days = menuWeek(menu, w.monday).days
              const range = dates.formatRange(
                local(days[0].date),
                local(days[days.length - 1].date),
              )
              return (
                <option key={w.monday} value={w.monday}>
                  Frescos · {range}
                </option>
              )
            })}
          </optgroup>
        </select>
      </label>
      <div className="row eyebrow">
        <span>Ingrediente</span>
        <span>Por comprar</span>
      </div>
      {!items.length && <p>Sin productos para esta selección.</p>}
      {items.map((item) => (
        <div key={item.ingredient} className="row">
          <strong>
            {item.ingredient}
            {item.covered > 0 && <small>Disponible · {amount(item, item.covered)}</small>}
          </strong>
          <span>{item.toBuy ? amount(item, item.toBuy) : 'Completo'}</span>
        </div>
      ))}
    </section>
  )
}

export function HouseholdKitchen({ food, account, remote, close }: Props) {
  // No renderizar ni un turno del permiso anterior con fechas o miembros de otro contexto.
  const { agenda, period } = food.plan
  const scope = JSON.stringify([
    account.family?.id,
    account.snapshot?.profile.id,
    account.status,
    agenda.profileId,
    agenda.householdId,
    agenda.monday,
    agenda.revision,
    period,
  ])
  return <Kitchen key={scope} food={food} account={account} remote={remote} close={close} />
}

function Kitchen({ food, account, remote, close }: Props) {
  const [home, setHome] = useState<Household>()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(true)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const pending = useRef<{ controller: AbortController; writing: boolean } | null>(null)

  const update = useCallback(
    async (command?: Permission) => {
      if (pending.current) return
      const controller = new AbortController()
      pending.current = { controller, writing: !!command }
      const { signal } = controller
      setBusy(true)
      setError('')
      setNotice('')
      try {
        household(account, food)
        food.acceptedWeek()
        const request = async (cmd: KitchenCommand): Promise<Household> => {
          signal.throwIfAborted()
          const { kitchen, view } = await remote(cmd, signal)
          signal.throwIfAborted()
          food.acceptedWeek()
          if (!kitchen || view.family?.id !== account.family?.id) throw new KitchenScopeError()
          const group = household(view, food)
          if (
            kitchen.share &&
            (kitchen.share.householdId !== food.plan.agenda.householdId ||
              !kitchen.share.profileIds.includes(food.plan.agenda.profileId) ||
              kitchen.share.profileIds.some((id) => !group.members.some((m) => m.id === id)))
          )
            throw new KitchenScopeError()
          const current = !!kitchen.share && currentMenu(food, kitchen.share)
          if (current && kitchen.combined) {
            const period = kitchen.combined.period ?? { start: kitchen.combined.monday, days: 7 }
            if (
              kitchen.combined.monday !== food.plan.agenda.monday ||
              menuDates(period).join() !== menuDates(food.plan.period).join()
            )
              throw new KitchenScopeError()
          }
          return { ...group, kitchen, current }
        }
        let next: Household
        try {
          next = await request(command ?? { type: 'kitchen' })
        } catch (cause) {
          if (!command || signal.aborted || !(cause instanceof TypeError ||
              (cause instanceof DOMException && cause.name === 'TimeoutError'))) throw cause
          // A falta de respuesta consultar el permiso vigente sin repetir la escritura.
          next = await request({ type: 'kitchen' })
          if (next.kitchen.revision !== command.revision + 1 ||
              permissionSnapshot(next.kitchen.share) !== permissionSnapshot(command.share)) {
            throw new KitchenPermissionUnconfirmed()
          }
        }
        if (command) {
          setNotice(command.share ? 'Permiso guardado.' : 'Permiso retirado.')
        }
        // La despensa se usa solo al consultar un permiso propio para el menú vigente.
        const { pantry, purchased } = food.inventory.stock
        const discount = next.kitchen.combined && (pantry?.length || purchased?.length)
        if (next.current && (command?.share || discount)) {
          try {
            next = await request({
              type: 'kitchen',
              pantry: stockItems(pantry),
              purchased: stockItems(purchased),
            })
          } catch (cause) {
            if (
              !(cause instanceof AccountRejection) ||
              ![400, 413].includes(cause.status) ||
              (!pantry?.length && !purchased?.length)
            )
              throw cause
            // Mantener disponible la revocación si la despensa local excede los límites del servidor.
            setError(
              'Revisa las cantidades de tu despensa y tus compras. No se pudo calcular el descuento.',
            )
          }
        }
        signal.throwIfAborted()
        setHome(next)
        setEditing(false)
      } catch (cause) {
        if (signal.aborted) return
        setHome(undefined)
        setError(
          cause instanceof KitchenScopeError
            ? 'Cambió tu sesión o tu hogar. Vuelve a entrar.'
            : cause instanceof AccountRejection && cause.status === 409
              ? 'Cambió el acuerdo o tu plan. Actualiza la lista antes de confirmar.'
              : cause instanceof KitchenPermissionUnconfirmed
                ? 'No se pudo comprobar el cambio de permiso. Actualiza la lista antes de intentarlo de nuevo.'
                : 'No se pudo verificar la compra del hogar. Revisa la conexión y actualiza la lista.',
        )
      } finally {
        if (!signal.aborted) {
          pending.current = null
          setBusy(false)
        }
      }
    },
    [food, account, remote],
  )

  useLayoutEffect(() => {
    setHome(undefined)
    void update()
    return () => {
      pending.current?.controller.abort()
      pending.current = null
    }
  }, [update])
  useEffect(() => onPageResume(() => {
    if (document.hidden || editing || pending.current?.writing) return
    // Ocultar la lista previa mientras se verifican los permisos actuales del hogar.
    pending.current?.controller.abort()
    pending.current = null
    void update()
  }), [editing, update])
  function dismiss() {
    pending.current?.controller.abort()
    close()
  }
  const share = home?.kitchen.share
  const combined = home?.current && home.kitchen.combined
  return (
    <Modal title="Compras del hogar" close={dismiss}>
      <div className="household-kitchen" aria-busy={busy}>
        {home && <p className="eyebrow">{home.name}</p>}
        <h3>{periodLabel(food.plan.period)}</h3>
        {notice && <p role="status">{notice}</p>}
        {busy ? (
          <p role="status">Consultando la compra…</p>
        ) : !home ? (
          <>
            <p role="alert">{error}</p>
            <button type="button" className="large secondary" onClick={() => void update()}>
              Actualizar lista
            </button>
          </>
        ) : !share || editing ? (
          home.members.length < 2 ? (
            <p>Para comprar juntos necesitas otra persona en este hogar.</p>
          ) : (
            <Agreement
              food={food}
              home={home}
              submit={update}
              cancel={share ? () => void update() : dismiss}
            />
          )
        ) : (
          <>
            <p>
              Compras con{' '}
              {home.members
                .filter(
                  (m) => m.id !== food.plan.agenda.profileId && share.profileIds.includes(m.id),
                )
                .map((m) => m.name)
                .join(', ')}
              .
            </p>
            {error ? (
              <p role="alert">{error}</p>
            ) : !home.current ? (
              <p role="status">
                Tu permiso corresponde a otro menú (
                {periodLabel(share.period ?? { start: share.monday, days: 7 })}). Edita y confirma
                el permiso para compartir el menú visible.
              </p>
            ) : (
              !combined && (
                <p role="status">
                  La lista aparecerá cuando todos confirmen el mismo grupo y período.
                </p>
              )
            )}
            <button className="large primary" type="button" onClick={() => void update()}>
              Actualizar lista
            </button>
            <div className="tools">
              <button type="button" onClick={() => setEditing(true)}>
                Editar permiso
              </button>
              <button
                type="button"
                onClick={() =>
                  void update({
                    type: 'shareKitchen',
                    revision: home.kitchen.revision,
                    share: null,
                  })
                }
              >
                Retirar permiso
              </button>
            </div>
            {!error && combined && <JointList combined={combined} menu={food.plan.menu} />}
          </>
        )}
      </div>
    </Modal>
  )
}
