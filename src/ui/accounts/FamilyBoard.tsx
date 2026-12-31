import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react'
import type { AccountCommand, AccountResult, AccountView } from '../../contracts/accounts'
import type { MedalCategory, Support } from '../../progress'
import { MemberCard } from '../FamilyMetrics'
import { label, Modal } from '../Shared'
import { onPageResume } from '../page-resume'

type Props = { view: AccountView; send: (cmd: AccountCommand) => Promise<AccountResult> }
type Board = NonNullable<AccountResult['board']>
type Command = Extract<AccountCommand, { type: 'familyBoard' | 'support' }>
type Reaction = Extract<Command, { type: 'support' }>

// React propaga la cancelación del tablón al diálogo de Mi perfil.
const dialogEvents = { onCancel: (event: SyntheticEvent) => event.stopPropagation() }
const supportError = 'No pudimos confirmar tu reacción. Actualiza la actividad antes de volver a intentarlo.'

const medals: Record<MedalCategory, string> = {
  activity: 'Mayor actividad',
  consistency: 'Constancia',
  improvement: 'Superación personal',
  goals: 'Metas cumplidas',
  personOfMonth: 'Persona del mes',
}
const options: Record<Support, string> = {
  '👏': 'Aplausos', '💪': 'Fuerza', '❤️': 'Corazón',
  '¡Buen trabajo!': '¡Buen trabajo!', '¡Vamos, tú puedes!': '¡Vamos, tú puedes!',
}

function identity(view: AccountView) {
  const profile = view.snapshot?.profile.id
  const family = view.family
  if (view.status !== 'active' || !family?.id || !profile || !family.members.some(m => m.id === profile) ||
      new Set(family.members.map(m => m.id)).size !== family.members.length) return
  return JSON.stringify([profile, family.id, view.email, view.role])
}

function sameMembers(view: AccountView, board: Board) {
  const members = new Set(view.family?.members.map(member => member.id))
  return members.size === board.members.length && board.members.every(member => members.delete(member.id))
}

function duration(minutes: number | null) {
  if (minutes === null) return 'Tiempo sin registrar'
  if (minutes > 0 && minutes < 1) return 'Menos de 1 min'
  return minutes.toLocaleString('es-DO', { maximumFractionDigits: 1 }) + ' min'
}

export function FamilyBoard(props: Props) {
  const scope = identity(props.view)
  if (!scope) return null
  return <Activity key={scope} {...props} />
}

function Activity({ view, send }: Props) {
  const [open, setOpen] = useState(false)
  const [board, setBoard] = useState<Board>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const pending = useRef<Command | null>(null)
  const refreshRequested = useRef(false)
  const current = board && sameMembers(view, board) ? board : undefined

  function close() {
    pending.current = null
    refreshRequested.current = false
    setOpen(false)
    setBusy(false)
    setBoard(undefined)
  }

  const request = useCallback(async function requestBoard(command: Command, expected?: Reaction) {
    if (pending.current) return
    pending.current = command
    if (command.type === 'familyBoard') setBoard(undefined)
    setBusy(true)
    setError('')
    setNotice('')
    const reaction = command.type === 'support' ? command : expected
    let verifyReaction = false
    try {
      const response = await send(command)
      if (pending.current !== command || refreshRequested.current) return
      const data = response.board
      if (!data || identity(response.view) !== identity(view) || !sameMembers(response.view, data)) {
        setBoard(undefined)
        setError('La actividad no está disponible para esta cuenta. Actualiza tu familia.')
        return
      }
      const reactions = data.reactions.filter(item => item.familyId === view.family?.id &&
        data.members.some(member => member.id === item.profileId) && Object.hasOwn(options, item.support))
      setBoard({
        ...data,
        members: data.members.map(({ id, name, count, minutes, sessions, medals, weight }) =>
          ({ id, name, count, minutes, sessions, medals, weight })),
        reactions,
      })
      if (reaction) {
        if (reactions.some(item => item.profileId === view.snapshot?.profile.id &&
          item.targetId === reaction.targetId && item.support === reaction.support)) setNotice('Reacción enviada.')
        else setError(supportError)
      }
    } catch {
      if (pending.current !== command || refreshRequested.current) return
      setBoard(undefined)
      verifyReaction = command.type === 'support' && !document.hidden
      if (!verifyReaction) setError(reaction ? supportError
        : 'No pudimos consultar la actividad familiar. Inténtalo de nuevo.')
    } finally {
      if (pending.current === command) {
        pending.current = null
        const refresh = refreshRequested.current
        refreshRequested.current = false
        if ((refresh || verifyReaction) && !document.hidden) void requestBoard({ type: 'familyBoard' }, reaction)
        else setBusy(false)
      }
    }
  }, [send, view])

  useEffect(() => () => { pending.current = null }, [])
  useEffect(() => {
    if (!open) return
    return onPageResume(event => {
      if (document.hidden) return
      if (pending.current) {
        if (pending.current.type === 'support' || event.type === 'online') {
          refreshRequested.current = true
          setBoard(undefined)
        }
        return
      }
      void request({ type: 'familyBoard' })
    })
  }, [open, request])

  function reactions(targetId: string, title: string) {
    if (!current) return null
    const received = current.reactions.filter(item => item.targetId === targetId)
    return (
      <details key={targetId}>
        <summary>{title} · Reacciones ({received.length})</summary>
        {received.map(item => (
          <p key={JSON.stringify([item.profileId, item.support])}>
            {current.members.find(member => member.id === item.profileId)?.name} · {options[item.support]}
          </p>
        ))}
        <p className="eyebrow">Enviar ánimo</p>
        {(Object.keys(options) as Support[]).map(support => {
          const sent = received.some(item => item.profileId === view.snapshot?.profile.id && item.support === support)
          return (
            <button key={support} type="button" className="row" aria-pressed={sent} disabled={busy || sent}
              onClick={() => void request({ type: 'support', targetId, support })}>
              {support !== options[support] && <span aria-hidden="true">{support}</span>}
              {options[support]}
            </button>
          )
        })}
      </details>
    )
  }

  return <div {...dialogEvents}>
    <button type="button" className="row" aria-haspopup="dialog" onClick={() => {
      setOpen(true)
      void request({ type: 'familyBoard' })
    }}>Ver actividad familiar</button>
    {open && <Modal title="Actividad familiar" close={close}>
      <button type="button" className="row" disabled={busy}
        onClick={() => void request({ type: 'familyBoard' })}>Actualizar</button>
      {busy && <p role="status">Actualizando la actividad familiar…</p>}
      {error && <p role="alert">{error}</p>}
      {board && !current && <p role="alert">Cambió tu familia. Actualiza la actividad.</p>}
      {current && <>
        {notice && <p role="status">{notice}</p>}
        <p className="eyebrow">Semana del {label(current.monday)}</p>
        {current.members.map(member => (
          <MemberCard key={member.id} name={member.name} weight={member.weight}
            household={view.family?.households.find(home =>
              home.id === view.family?.members.find(m => m.id === member.id)?.householdId)?.name}
            medal={member.medals[0] && medals[member.medals[0].category]}
            activity={member.count
              ? `${member.count} ${member.count === 1 ? 'sesión' : 'sesiones'} · ${duration(member.minutes)}`
              : 'Sin sesiones esta semana.'}>
            {current.leaders.sessions.includes(member.id) && <p>Más sesiones de la semana</p>}
            {current.leaders.minutes.includes(member.id) && <p>Más minutos de la semana</p>}
            {member.sessions.map(session => reactions(session.targetId,
              `${session.title} · ${label(session.date)} · ${duration(session.minutes)}`))}
            {member.medals.map(medal => reactions(medal.targetId,
              `Medalla · ${medals[medal.category]} · ${label(medal.date)}`))}
          </MemberCard>
        ))}
      </>}
    </Modal>}
  </div>
}
