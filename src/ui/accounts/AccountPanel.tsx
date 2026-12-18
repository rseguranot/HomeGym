import { FamilyBoard } from './FamilyBoard'
import { AndroidDownloadPanel } from './AndroidDownloadPanel'
import type { PhotoExportRequest } from './PhotoExportPanel'
import { lazy, Suspense, useId, useRef, useState, type FormEvent } from 'react'
import type { AccountCommand, AccountResult, AccountView, Role } from '../../contracts/accounts'
import { laboratory } from '../../data/accountClient'
import { withLocalMeals } from '../../integration/food-export'
import { AccountDialog, type AccountAction, type AccountTask } from './AccountDialog'

const PhotoExport = import.meta.env.MODE === 'pilot' && import.meta.env.VITE_PROGRESS_PHOTOS === 'enabled'
  ? lazy(() => import('./PhotoExportPanel').then(({ PhotoExportPanel }) => ({ default: PhotoExportPanel })))
  : null

interface Props {
  view: AccountView
  send: (cmd: AccountCommand) => Promise<AccountResult>
  logout: () => void
  token?: string
  photoExport?: PhotoExportRequest
}

const roles: Record<Role, string> = {
  owner: 'Propietario de HomeGym',
  admin: 'Administrador familiar',
  member: 'Miembro familiar',
}

const ageError = 'Ingresa una edad de 15 a 110 años cumplidos.'

const success: Partial<Record<AccountAction['type'], string>> = {
  view: 'Información actualizada.',
  addHousehold: 'Hogar creado.',
  move: 'Hogar actualizado.',
  revoke: 'Invitación revocada.',
  requestRecovery: 'Solicitud enviada. Tras la revisión del propietario, actualiza tu cuenta.',
  approveRecovery: 'Recuperación aprobada.',
  export: 'Se inició la descarga de tu historial.',
}

function download(exported: unknown) {
  if (exported == null) throw new Error('Falta el historial.')
  const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = 'homegym-historial.json'
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}

// Descartar los datos de formularios y enlaces al cambiar la cuenta o sus permisos.
export function AccountPanel(props: Props) {
  const { email, status, role, family, snapshot, recoveryAvailable } = props.view
  return <Panel key={JSON.stringify([email, status, role, family?.id, snapshot?.profile.id, recoveryAvailable])} {...props} />
}

function Panel({ view, send, logout, token, photoExport }: Props) {
  const [task, setTask] = useState<AccountTask>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const pending = useRef(false)
  const panel = useRef<HTMLElement>(null)
  const errorId = useId()
  const { role, status, recoveryAvailable } = view
  const age = view.age ?? view.snapshot?.answers.age
  const canExportPhotos = (status === 'active' || status === 'inactive') &&
    age !== undefined && Number.isInteger(age) && age >= 18 && age <= 110
  const family = status === 'active' ? view.family : undefined
  const owner = role === 'owner'
  const manages = owner || role === 'admin'
  const waiting = status === 'invitedOnly' || status === 'inactive'
  const managesOthers = role === 'admin' && !!family && family.members.length > 1
  const invitations = view.invitations?.filter(item => owner || item.role === 'member') ?? []

  function open(next?: AccountTask) {
    if (pending.current) return
    setError('')
    setNotice('')
    setTask(next)
  }

  async function submit(command: AccountAction) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await send(command)
      if (command.type === 'invite') {
        if (!result.invitationToken) throw new Error('Falta el enlace de invitación.')
        // Evitar reenviar parámetros de autenticación o un fragmento anterior.
        const base = window.location.origin + window.location.pathname
        const url = base + '#invite=' + encodeURIComponent(result.invitationToken)
        setTask({ type: 'link', url, email: command.email })
      } else {
        if (command.type === 'export') {
          if (!panel.current?.isConnected) return
          const history = laboratory ? await withLocalMeals(view, result) : result.exported
          // Una salida o un cambio de perfil durante la lectura invalida la descarga.
          if (!panel.current?.isConnected) return
          download(history)
        }
        setTask(undefined)
        setNotice(success[command.type] ?? '')
        if (command.type === 'delete') logout()
      }
    } catch {
      // El error de transporte puede incluir detalles privados de la solicitud.
      const messages: Partial<Record<AccountAction['type'], string>> = {
        acceptInvite: 'No se pudo aceptar la invitación. Comprueba la cuenta de Google, la edad, la vigencia del enlace y los cupos disponibles.',
        invite: 'No se pudo crear el enlace. Revisa el correo y las invitaciones pendientes.',
        requestRecovery: 'No se pudo enviar la solicitud. Comprueba el correo anterior.',
        export: 'No se pudo descargar tu historial. Inténtalo de nuevo.',
      }
      setError(messages[command.type] ?? 'No se pudo completar la operación. Actualiza tu cuenta e inténtalo de nuevo.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const age = Number(new FormData(event.currentTarget).get('age'))
    if (!Number.isInteger(age) || age < 15 || age > 110) {
      setNotice('')
      setError(ageError)
      event.currentTarget.querySelector('input')?.focus()
      return
    }
    if (token) void submit({ type: 'acceptInvite', age, token })
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name') ?? '').trim()
    const household = String(data.get('household') ?? '').trim()
    if (name && household) void submit({ type: 'createFamily', name, household })
  }

  return (
    <section ref={panel} aria-label="Cuenta y familia" aria-busy={busy}
      onKeyDownCapture={event => {
        if (event.key === 'Escape' && pending.current) event.preventDefault()
      }}>
      <fieldset disabled={busy}>
        <legend className="eyebrow">{role ? roles[role] : 'Acceso por invitación'}</legend>
        <p>{view.email}</p>
        {!task && error && <p id={errorId} role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}

        {token && !waiting && (
          <section className="panel">
            <p>Esta cuenta ya tiene acceso. Si recibiste el enlace en otro correo, cambia de cuenta para aceptarlo.</p>
            <button type="button" className="row" onClick={logout}>Cambiar de cuenta</button>
          </section>
        )}

        {waiting && (
          <section className="panel">
            <h2>{status === 'inactive' ? 'Tu historial se conserva' : 'Invitación a HomeGym'}</h2>
            {token ? (
              <form onSubmit={accept} noValidate>
                <p>Usa la cuenta de Google a la que se envió esta invitación.</p>
                <label>Edad en años cumplidos
                  <input type="number" inputMode="numeric" min={15} max={110} step={1}
                    required name="age" defaultValue={view.age} readOnly={view.age !== undefined}
                    aria-invalid={error === ageError || undefined}
                    aria-describedby={error === ageError ? errorId : undefined}
                    onChange={() => setError('')} />
                </label>
                <small>Desde los 15 años si está habilitado el acceso adolescente. Para administrar una familia debes tener al menos 18.</small>
                <button className="large primary" type="submit">Aceptar invitación</button>
              </form>
            ) : (
              <p>{status === 'inactive'
                ? 'Para volver, abre una nueva invitación con esta misma cuenta.'
                : 'Abre el enlace de invitación con la cuenta de Google indicada.'}</p>
            )}
            {token && <button type="button" className="row" onClick={logout}>Cambiar de cuenta</button>}
            {status === 'invitedOnly' && recoveryAvailable === true && (
              <button type="button" className="row" onClick={() => open({ type: 'requestRecovery' })}>
                Recuperar mi cuenta
              </button>
            )}
          </section>
        )}

        {manages && status === 'needsFamily' && (
          <form className="panel" onSubmit={create}>
            <h2>Crea tu familia</h2>
            <p>Un grupo admite hasta cinco personas, aunque vivan en distintos hogares.</p>
            <label>Nombre de la familia
              <input name="name" required maxLength={70} pattern={'.*\\S.*'} />
            </label>
            <label>Nombre del primer hogar
              <input name="household" required maxLength={70} pattern={'.*\\S.*'} />
            </label>
            <button type="submit" className="large primary">Crear familia</button>
          </form>
        )}

        {family && (
          <section className="panel">
            <h2>{family.name}</h2>
            <p>{family.members.length} de 5 cupos ocupados</p>
            {status === 'active' && <FamilyBoard key={family.id + ':' + view.snapshot?.profile.id} view={view} send={send} />}
            {family.households.map(home => (
              <section key={home.id}>
                <h3>{home.name}</h3>
                {family.members.filter(person => person.householdId === home.id).map(person => (
                  <div key={person.id}>
                    <p>{person.name} · {roles[person.role]}</p>
                    {role === 'admin' && person.canReceiveAdmin && (
                      <button type="button" className="row" onClick={() => open({ type: 'transferAdmin', member: person })}>
                        Transferir administración a {person.name}
                      </button>
                    )}
                    {manages && family.households.length > 1 && (
                      <button type="button" className="row" onClick={() => open({ type: 'move', member: person })}>
                        Cambiar de hogar a {person.name}
                      </button>
                    )}
                  </div>
                ))}
              </section>
            ))}
            {manages && (
              <>
                <button type="button" className="row" onClick={() => open({ type: 'addHousehold' })}>
                  Agregar hogar
                </button>
                <button type="button" className="large primary"
                  disabled={family.members.length >= 5 || !family.households.length}
                  onClick={() => open({ type: 'invite', role: 'member' })}>
                  Invitar familiar
                </button>
                {family.members.length >= 5 && <p>Todos los cupos de tu familia están ocupados.</p>}
              </>
            )}
          </section>
        )}

        {owner && !waiting && (
          <section className="panel">
            <h2>Administración de HomeGym</h2>
            <button type="button" className="row" onClick={() => open({ type: 'invite', role: 'admin' })}>
              Invitar administrador
            </button>
            {recoveryAvailable === true && view.recoveries?.map(request => (
              <button type="button" key={request.id} className="row"
                onClick={() => open({ type: 'approveRecovery', request })}>
                Revisar recuperación de {request.previousEmail}
              </button>
            ))}
          </section>
        )}

        {manages && !waiting && invitations.length > 0 && (
          <section className="panel">
            <h3>Invitaciones pendientes</h3>
            {invitations.map(invitation => (
              <div key={invitation.id}>
                <small>{roles[invitation.role]} · Vence el {new Date(invitation.expiresAt).toLocaleString('es')}</small>
                <button type="button" className="row" onClick={() => open({ type: 'revoke', invitation })}>
                  Revocar invitación de {invitation.email}
                </button>
              </div>
            ))}
          </section>
        )}

        <section className="panel">
          <h3>Mi cuenta</h3>
          {import.meta.env.MODE === 'pilot' && status === 'active' && view.androidDownloadAvailable === true &&
            <AndroidDownloadPanel key={JSON.stringify([view.snapshot?.profile.id, view.family?.id, view.role,
              view.family?.members.find(member => member.id === view.snapshot?.profile.id)?.householdId])} />}
          <button type="button" className="row" onClick={() => void submit({ type: 'view' })}>
            Actualizar mi cuenta
          </button>
          {status !== 'invitedOnly' && (
            <button type="button" className="row" onClick={() => void submit({ type: 'export' })}>
              Descargar mi historial
            </button>
          )}
          {PhotoExport && photoExport && canExportPhotos && (
            <Suspense fallback={<p role="status">Cargando descarga de fotos…</p>}>
              <PhotoExport request={photoExport}
                key={view.family?.members.find(member => member.id === view.snapshot?.profile.id)?.householdId} />
            </Suspense>
          )}
          {status !== 'invitedOnly' && !owner && (
            <>
              {managesOthers && (
                <p>Para salir o eliminar tu cuenta, primero transfiere la administración a otro adulto de tu familia.</p>
              )}
              {status === 'active' && (
                <button type="button" className="row" disabled={managesOthers} onClick={() => open({ type: 'leave' })}>
                  Salir de la familia
                </button>
              )}
              <button type="button" className="row" disabled={managesOthers} onClick={() => open({ type: 'delete' })}>
                Eliminar mi cuenta
              </button>
            </>
          )}
          {!family && (
            <button type="button" className="row" onClick={logout}>Cerrar sesión</button>
          )}
        </section>
      </fieldset>
      {task && (
        <AccountDialog key={task.type} task={task} view={view} submit={submit}
          busy={busy} error={error} close={() => open()} />
      )}
    </section>
  )
}
