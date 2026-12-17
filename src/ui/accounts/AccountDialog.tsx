import { useState, type FormEvent, type ReactNode } from 'react'
import type { AccountCommand, AccountView } from '../../contracts/accounts'
import { Modal } from '../Shared'

export type AccountAction = Exclude<AccountCommand, { type: 'planner' }>
type Family = NonNullable<AccountView['family']>
type Invitation = NonNullable<AccountView['invitations']>[number]
type Recovery = NonNullable<AccountView['recoveries']>[number]

export type AccountTask =
  | { type: 'invite'; role: 'admin' | 'member' }
  | { type: 'link'; url: string; email: string }
  | { type: 'addHousehold' }
  | { type: 'move'; member: Family['members'][number] }
  | { type: 'transferAdmin'; member: Family['members'][number] }
  | { type: 'revoke'; invitation: Invitation }
  | { type: 'leave' }
  | { type: 'delete' }
  | { type: 'requestRecovery' }
  | { type: 'approveRecovery'; request: Recovery }

interface Props {
  task: AccountTask
  view: AccountView
  submit: (command: AccountAction) => void
  busy: boolean
  error: string
  close: () => void
}

function InvitationLink({ url, email }: { url: string; email: string }) {
  const [status, setStatus] = useState<'ready' | 'copied' | 'manual'>('ready')
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setStatus('copied')
    } catch {
      setStatus('manual')
    }
  }
  return (
    <>
      <p>Comparte este enlace de un solo uso únicamente con {email}. Cópialo antes de cerrar.</p>
      <button type="button" className="large primary" onClick={copy}>Copiar enlace</button>
      {status === 'copied' && <p role="status">Enlace copiado.</p>}
      {status === 'manual' && (
        <label>
          Selecciona y copia el enlace de invitación
          <input readOnly value={url} onFocus={event => event.currentTarget.select()} />
        </label>
      )}
    </>
  )
}

export function AccountDialog({ task, view, submit, busy, error, close }: Props) {
  const [confirmed, setConfirmed] = useState(false)
  const [destination, setDestination] = useState('')
  const households = view.family?.households ?? []

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const text = (field: string) => String(data.get(field) ?? '').trim()
    const email = text('email').toLowerCase()
    switch (task.type) {
      case 'invite':
        if (task.role === 'admin') submit({ type: 'invite', role: 'admin', email })
        else submit({ type: 'invite', role: 'member', email, householdId: text('householdId') })
        break
      case 'addHousehold':
        submit({ type: 'addHousehold', name: text('name') })
        break
      case 'transferAdmin':
        if (confirmed) submit({ type: 'transferAdmin', memberId: task.member.id, confirm: true })
        return
      case 'move':
        if (destination && destination !== task.member.householdId) {
          submit({ type: 'move', memberId: task.member.id, householdId: destination })
        }
        break
      case 'requestRecovery':
        submit({ type: 'requestRecovery', previousEmail: email })
        break
      case 'approveRecovery':
        if (confirmed) submit({ type: 'approveRecovery', requestId: task.request.id, identityChecked: true })
        break
      case 'revoke':
        submit({ type: 'revoke', invitationId: task.invitation.id })
        break
      case 'leave':
        submit({ type: 'leave', confirm: true })
        break
      case 'delete':
        if (confirmed) submit({ type: 'delete', confirm: true })
        break
    }
  }

  function confirmation(label: string) {
    return (
      <label className="questionnaire-option">
        <input type="checkbox" required checked={confirmed}
          onChange={event => setConfirmed(event.currentTarget.checked)} />
        <span>{label}</span>
      </label>
    )
  }

  function dialog(title: string, content: ReactNode, action: string, enabled = true) {
    return (
      <Modal title={title} close={close}>
        <form aria-label={title} onSubmit={send} aria-busy={busy}>
          <fieldset disabled={busy}>
            {content}
            {error && <p role="alert">{error}</p>}
            <button type="submit" className="large primary" disabled={!enabled || busy}>{action}</button>
            <button type="button" className="large secondary" onClick={close}>Cancelar</button>
          </fieldset>
        </form>
      </Modal>
    )
  }

  switch (task.type) {
    case 'link':
      return (
        <Modal title="Invitación creada" close={close}>
          <InvitationLink url={task.url} email={task.email} />
        </Modal>
      )
    case 'invite':
      return dialog(task.role === 'admin' ? 'Invitar administrador' : 'Invitar familiar', <>
        <p>{task.role === 'admin'
          ? 'Esta persona podrá crear y administrar su propia familia.'
          : 'La persona se unirá a tu familia en el hogar elegido.'}</p>
        <label>Correo de Google<input name="email" type="email" autoComplete="off" required maxLength={254} /></label>
        <small>Si vuelves a invitar al mismo correo, se invalidará el enlace anterior.</small>
        {task.role === 'member' && (
          <label>Hogar
            <select name="householdId" required>
              {households.map(home => <option key={home.id} value={home.id}>{home.name}</option>)}
            </select>
          </label>
        )}
      </>, 'Crear invitación')
    case 'addHousehold':
      return dialog('Agregar hogar',
        <label>Nombre del hogar<input name="name" required maxLength={70} pattern={'.*\\S.*'} /></label>,
        'Guardar hogar')
    case 'move':
      return dialog('Cambiar de hogar', <>
        <p>Elige el nuevo hogar de {task.member.name} dentro de tu familia.</p>
        <label>Nuevo hogar
          <select value={destination} required onChange={event => setDestination(event.currentTarget.value)}>
            <option value="">Selecciona un hogar</option>
            {households.filter(home => home.id !== task.member.householdId).map(home =>
              <option key={home.id} value={home.id}>{home.name}</option>)}
          </select>
        </label>
      </>, 'Guardar cambio', !!destination)
    case 'transferAdmin':
      return dialog('Transferir administración', <>
        <p>{task.member.name} podrá invitar familiares y administrar los hogares. Las invitaciones pendientes del grupo se cancelarán.</p>
        <p>Seguirás en la familia como integrante. Después podrás salir si lo deseas.</p>
        {confirmation('Quiero transferir la administración a ' + task.member.name + '.')}
      </>, 'Confirmar transferencia', confirmed)
    case 'revoke':
      return dialog('Revocar invitación',
        <p>El enlace enviado a {task.invitation.email} dejará de funcionar.</p>,
        'Confirmar revocación')
    case 'requestRecovery':
      return dialog('Recuperar mi cuenta', <>
        <p>Para vincular tu historial a {view.email}, el propietario debe verificar tu identidad fuera de HomeGym y aprobar la solicitud.</p>
        <p>La recuperación conserva tus permisos. Si saliste de la familia, necesitarás otra invitación.</p>
        <label>Correo anterior de Google<input name="email" type="email" autoComplete="off" required maxLength={254} /></label>
      </>, 'Solicitar recuperación')
    case 'approveRecovery':
      return dialog('Revisar recuperación', <>
        <p>Cuenta anterior · {task.request.previousEmail}</p>
        <p>Cuenta nueva · {task.request.newEmail}</p>
        <p>La cuenta nueva recibirá el historial y los permisos vigentes de la anterior.</p>
        {confirmation('Verifiqué la identidad de esta persona fuera de HomeGym.')}
      </>, 'Aprobar recuperación', confirmed)
    case 'leave':
      return dialog('Salir de la familia', <>
        <p>Liberarás tu cupo y perderás el acceso al grupo. Tu historial se conservará. Para volver necesitarás otra invitación.</p>
        {view.role === 'admin' && <p>Se cancelarán las invitaciones que tengas pendientes.</p>}
      </>, 'Confirmar salida')
    case 'delete':
      return dialog('Eliminar mi cuenta', <>
        <p>Se eliminarán tu cuenta de HomeGym y tu historial. Una nueva invitación no permitirá recuperarlos.</p>
        {view.role === 'admin' && view.status !== 'needsFamily' && (
          <p>También se eliminarán el grupo que administras y sus hogares.</p>
        )}
        {confirmation('Entiendo que perderé mi historial de forma permanente.')}
      </>, 'Eliminar definitivamente', confirmed)
  }
}
