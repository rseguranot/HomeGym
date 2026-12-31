import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, UserRound, Check } from 'lucide-react'
import { WeightSelector } from './WeightSelector'
import { AccountRejection, type AccountView, type AccountCommand, type AccountResult } from '../contracts/accounts'
import type { Action } from '../contracts'
import { labProfiles } from '../contracts/lab'
import {
  laboratory,
  invitationToken,
  login,
  restoreAccount,
  requestPhotoExport,
  requestProgressPhoto,
  sendCommand,
  signOut,
  watchExpiry,
  watchAccountDenial,
  Expired,
} from '../data/accountClient'
import { AccountPanel } from './accounts/AccountPanel'
import { Brand, Portrait, Modal, label } from './Shared'
import { withBreakCheck, withUnstarted } from '../data/planner'
import { Dashboard, Preview } from './Week'
import Questionnaire from './questionnaire/Questionnaire'
import { Updates } from '../updates/Updates'
import { watchTrainingSync } from '../integration/sync'
import { onPageResume } from './page-resume'
import { watchWorkoutHistory } from './workout-history'
import { trainingStore } from '../training/storage'
import { clearAndroid, isAndroid } from '../reminders/android'
import { setBackground } from '../reminders/account-device'
import { deleteFoodProfile } from '../integration/food'
import { endKey, membershipKey, notifyMembershipChange } from '../integration/account-scope'
import { classifyAccountView, sameAccountScope } from './account-scope'
import type { PhotoCommand, PhotoExportCommand } from '../progress/photos'

const PrivatePhotos = import.meta.env.MODE === 'pilot' && import.meta.env.VITE_PROGRESS_PHOTOS === 'enabled'
  ? lazy(() => import('./PrivateProgressPhotos').then(({ PrivateProgressPhotos }) => ({ default: PrivateProgressPhotos })))
  : null

function PastWeeks({ remote, profileId }: {
  remote: (command: AccountCommand, signal: AbortSignal) => Promise<AccountResult>
  profileId: string
}) {
  const [weeks, show] = useState<AccountResult['weeks']>()
  const [error, fail] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    return watchWorkoutHistory(profileId, async signal => {
      fail(false)
      const { weeks: rows } = await remote({ type: 'weekHistory' }, signal)
      if (!rows) throw new Error('No se pudo consultar el historial.')
      return rows
    }, show, () => fail(true))
  }, [open, profileId, remote])
  return <details onToggle={event => {
    if (event.target !== event.currentTarget) return
    setOpen(event.currentTarget.open)
    if (event.currentTarget.open) return
    show(undefined)
    fail(false)
  }}>
    <summary className="row">Semanas anteriores</summary>
    {error ? <p role="alert">Cierra y vuelve a abrir el historial para reintentar.</p>
      : !weeks ? <p>Consultando semanas…</p>
      : !weeks.length ? <p>Aún no hay semanas anteriores.</p>
      : weeks.map(week => <details key={week.monday}>
        <summary className="row">Semana del {label(week.monday)} de {week.monday.slice(0, 4)}</summary>
        {week.days.map(day => <p key={day.date}>{label(day.date)} · {day.title ?? 'Descanso'}
          {day.completed === undefined ? '' : day.completed ? ' · Completado' : ' · Parcial'}</p>)}
      </details>)}
  </details>
}

export default function AccountApp() {
  const [view, setView] = useState<AccountView | null>()
  const [accessUnverified, concealAccount] = useState(false)
  const verified = useRef<AccountView | null>(null)
  const verification = useRef<{ controller: AbortController; reconnected: boolean } | null>(null)
  const requested = useRef(false)
  const afterDenial = useRef(false)
  const [profile, open] = useState(false)
  const [busy, lock] = useState(false)
  const [error, report] = useState('')
  const [pendingSync, setPendingSync] = useState('')
  const [purgeIssue, setPurgeIssue] = useState(false)
  const membership = view && classifyAccountView(view)
  const scope = !accessUnverified && membership?.kind === 'confirmed' ? membership.scope : undefined
  const scopeKey = scope && JSON.stringify(scope)
  const holder = scope?.profileId
  const photoAge = view?.age ?? view?.snapshot?.answers.age ?? 0
  const photoExportKey = PrivatePhotos && !accessUnverified && view && Number.isInteger(photoAge) &&
    photoAge >= 18 && photoAge <= 110 && (scope || view.status === 'inactive')
    ? JSON.stringify([view.email, view.status, scopeKey]) : undefined
  const currentPhotoExport = useRef(photoExportKey)
  currentPhotoExport.current = photoExportKey
  // También al arrancar sin sesión recuperable, cuando no se llegó a montar el panel.
  const activeProfile = holder && view?.snapshot?.active ? holder : undefined
  useEffect(() => {
    if (view === undefined || activeProfile || !isAndroid()) return
    let current = true
    void clearAndroid().catch(() => {
      if (current) report('No se pudieron retirar los avisos. Revisa los permisos de Android.')
    })
    return () => { current = false }
  }, [activeProfile, view === undefined])
  const currentHolder = useRef(holder)
  currentHolder.current = holder
  const [token, setToken] = useState(invitationToken)
  const [theme, setTheme] = useState(() => localStorage.getItem('hg-theme') || 'oscuro')
  const generation = useRef(0)
  const pending = useRef(false)
  const publishView = useCallback((next: AccountView | null) => {
    const previous = verified.current && classifyAccountView(verified.current)
    const incoming = next && classifyAccountView(next)
    if (incoming?.kind === 'invalid') {
      generation.current++
      currentHolder.current = undefined
      concealAccount(true)
      open(false)
      throw new Error('No pudimos verificar tu acceso a la familia.')
    }
    if (previous?.kind === 'confirmed' &&
        (incoming?.kind !== 'confirmed' || !sameAccountScope(previous.scope, incoming.scope))) {
      generation.current++
      currentHolder.current = undefined
      open(false)
    }
    verified.current = next
    concealAccount(false)
    setView(next)
  }, [])

  const revalidate = useCallback((reason: 'resume' | 'online' | 'denied' = 'resume'): void => {
    if (!verified.current) return
    if (reason === 'denied') afterDenial.current = true
    if (verification.current) {
      // La lectura en curso puede ser anterior a la reconexión o al cambio de permisos.
      if (reason === 'resume' || (reason === 'online' && verification.current.reconnected)) return
      verification.current.controller.abort()
      verification.current = null
    }
    if (document.hidden) return
    if (pending.current) {
      requested.current = true
      return
    }
    const controller = new AbortController()
    const current = generation.current
    verification.current = { controller, reconnected: reason === 'online' }
    const stillCurrent = () => !controller.signal.aborted && generation.current === current
    void sendCommand({ type: 'view' }, controller.signal).then(({ view: next }) => {
      if (!stillCurrent()) return
      publishView(next)
    }).catch((error: unknown) => {
      if (!stillCurrent()) return
      if (error instanceof Expired) {
        publishView(null)
        report(error.message)
      } else if (afterDenial.current || (error instanceof AccountRejection && error.status === 403)) {
        generation.current++
        currentHolder.current = undefined
        concealAccount(true)
        open(false)
      }
    }).finally(() => {
      if (verification.current?.controller !== controller) return
      verification.current = null
      afterDenial.current = false
    })
  }, [publishView])

  useEffect(() => {
    const stop = onPageResume(event => revalidate(event.type === 'online' ? 'online' : 'resume'))
    const offline = () => {
      if (verification.current) verification.current.reconnected = false
    }
    const unsubscribe = watchAccountDenial(() => revalidate('denied'))
    window.addEventListener('offline', offline)
    return () => {
      verification.current?.controller.abort()
      verification.current = null
      unsubscribe()
      stop()
      window.removeEventListener('offline', offline)
    }
  }, [revalidate])

  // Consultar la bitácora no debe reemplazar la vista del plan con una respuesta vieja.
  const journalRemote = useCallback(async (command: AccountCommand, signal?: AbortSignal) => {
    const current = generation.current
    if (!holder || currentHolder.current !== holder) throw new Error('Revisa tu sesión.')
    try {
      const response = await sendCommand(command, signal)
      if (signal?.aborted || current !== generation.current || currentHolder.current !== holder) throw new Error('Cambió la sesión.')
      const incoming = classifyAccountView(response.view)
      if (!scope || incoming.kind !== 'confirmed' || !sameAccountScope(scope, incoming.scope)) {
        revalidate('denied')
        throw new Error('Cambió tu acceso a la familia.')
      }
      return response
    } catch (error) {
      if (error instanceof Expired && !signal?.aborted && current === generation.current && currentHolder.current === holder) {
        generation.current++
        open(false)
        publishView(null)
        report(error.message)
      }
      throw error
    }
  }, [scopeKey, holder, revalidate, publishView])
  const photoRemote = useCallback(async <C extends PhotoCommand,>(command: C, signal: AbortSignal) => {
    const current = generation.current
    const stillCurrent = () => !signal.aborted && generation.current === current && currentHolder.current === holder
    if (!scope || !holder || !stillCurrent()) throw new DOMException('Cambió tu sesión.', 'AbortError')
    try {
      const result = await requestProgressPhoto(command, scope, signal)
      if (!stillCurrent()) throw new DOMException('Cambió tu sesión.', 'AbortError')
      return result
    } catch (error) {
      if (error instanceof Expired && stillCurrent()) {
        generation.current++
        open(false)
        publishView(null)
        report(error.message)
      }
      throw error
    }
  }, [scopeKey, holder, publishView])
  const readPhotoDates = useCallback(async (signal: AbortSignal) => {
    const photos = await photoRemote({ type: 'list' }, signal)
    return photos.map(photo => photo.date)
  }, [photoRemote])
  const exportPhotos = useCallback(async <C extends PhotoExportCommand,>(command: C, signal: AbortSignal) => {
    const current = generation.current
    const stillCurrent = () => !signal.aborted && generation.current === current &&
      currentPhotoExport.current === photoExportKey
    if (!photoExportKey || !stillCurrent()) throw new DOMException('Cambió tu sesión.', 'AbortError')
    try {
      const result = await requestPhotoExport(command, signal)
      if (!stillCurrent()) throw new DOMException('Cambió tu sesión.', 'AbortError')
      return result
    } catch (error) {
      if (error instanceof Expired && stillCurrent()) {
        generation.current++
        open(false)
        publishView(null)
        report(error.message)
      }
      throw error
    }
  }, [photoExportKey, publishView])
  useEffect(() => {
    setPendingSync('')
    if (!holder) return
    const current = generation.current
    return watchTrainingSync(
      holder,
      async (command, signal) => {
        try {
          const response = await sendCommand(command, signal)
          if (signal?.aborted || generation.current !== current) throw new Error('Cambió la sesión.')
          const incoming = classifyAccountView(response.view)
          if (!scope || incoming.kind !== 'confirmed' || !sameAccountScope(scope, incoming.scope))
            revalidate('denied')
          // Un cierre ya aceptado conserva el recibo y no vuelve a enviarse.
          return response
        } catch (error) {
          if (error instanceof Expired && !signal?.aborted && generation.current === current) {
            generation.current++
            open(false)
            publishView(null)
            report(error.message)
          }
          throw error
        }
      },
      setPendingSync,
    )
  }, [scopeKey, holder, revalidate, publishView])
  const [identity, choose] = useState(() => import.meta.env.MODE === 'lab' ? labProfiles[0].sub : '')
  const authenticated = Boolean(view)
  useEffect(() => {
    if (!authenticated) return
    return watchExpiry(() => {
      generation.current++
      open(false)
      publishView(null)
      report('La sesión venció. Vuelve a entrar con Google.')
    })
  }, [authenticated, publishView])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('hg-theme', theme)
  }, [theme])
  useEffect(() => {
    const current = generation.current
    restoreAccount()
      .then((v) => {
        if (current === generation.current) publishView(v)
      })
      .catch(() => {
        if (current !== generation.current) return
        publishView(null)
        report('No pudimos recuperar la sesión. Revisa tu conexión o inicia sesión de nuevo.')
      })
    function change() {
      setToken(invitationToken())
    }
    function changed(event: StorageEvent) {
      const member = currentHolder.current
      const changedGroup = member && event.key === membershipKey(member)
      if (changedGroup) revalidate('denied')
      if (event.key === endKey) {
        generation.current++
        verification.current?.controller.abort()
        verification.current = null
        requested.current = false
        afterDenial.current = false
        open(false)
        publishView(null)
        if (laboratory) sessionStorage.removeItem('hg-lab-token')
        else void signOut()
      }
    }
    window.addEventListener('hashchange', change)
    window.addEventListener('storage', changed)
    return () => {
      window.removeEventListener('hashchange', change)
      window.removeEventListener('storage', changed)
    }
  }, [publishView, revalidate])
  async function enter() {
    if (pending.current) return
    pending.current = true
    lock(true)
    report('')
    try {
      await login(identity)
      if (laboratory) publishView(await restoreAccount())
    } catch {
      report('No se pudo abrir la cuenta. Intenta de nuevo.')
    } finally {
      lock(false)
      pending.current = false
    }
  }
  function logout() {
    generation.current++
    verification.current?.controller.abort()
    verification.current = null
    requested.current = false
    afterDenial.current = false
    open(false)
    publishView(null)
    report('')
    localStorage.setItem(endKey, crypto.getRandomValues(new Uint32Array(4)).join('-'))
    void signOut().catch(() => report('Revisa tu conexión para cerrar la sesión en Google.'))
  }
  async function send(command: AccountCommand) {
    if (pending.current) throw new Error('Espera a que termine la operación anterior.')
    const current = generation.current
    if (verification.current) {
      verification.current.controller.abort()
      verification.current = null
      requested.current = true
    }
    pending.current = true
    lock(true)
    report('')
    try {
      const submit = () => {
        if (current !== generation.current || currentHolder.current !== holder) throw new Error('Cambió la sesión.')
        return sendCommand(command)
      }
      const response = command.type === 'planner' && snapshot
        ? await withBreakCheck(snapshot, command.action, submit)
        : await submit()
      const affected: string[] = []
      if (command.type === 'move' || command.type === 'transferAdmin') affected.push(command.memberId)
      if (holder && (command.type === 'leave' || command.type === 'delete' || command.type === 'transferAdmin'))
        affected.push(holder)
      for (const profileId of affected) {
        try {
          notifyMembershipChange(profileId)
        } catch {
          report('Cierra las otras pestañas de HomeGym para actualizar el acceso.')
        }
      }
      if (command.type === 'delete' && response.deletedProfileId) {
        await Promise.all([
          Promise.resolve().then(() => localStorage.removeItem('hg-training-device:' + response.deletedProfileId)),
          Promise.resolve().then(() => setBackground(response.deletedProfileId!, false)),
          trainingStore.deleteProfile(response.deletedProfileId),
          deleteFoodProfile(response.deletedProfileId),
        ]).catch(() => {
          setPurgeIssue(true)
        })
      }
      if (current !== generation.current) throw new Error('Cambió la sesión.')
      if (command.type === 'acceptInvite' || command.type === 'delete') setToken(undefined)
      if (response.view.status !== 'active') open(false)
      publishView(response.view)
      return response
    } catch (e) {
      if (e instanceof Expired && current === generation.current) {
        open(false)
        publishView(null)
        report(e.message)
      } else if (command.type === 'planner')
        report(e instanceof Error ? e.message : 'No pudimos guardar.')
      throw e
    } finally {
      pending.current = false
      lock(false)
      if (requested.current) {
        requested.current = false
        revalidate()
      }
    }
  }
  const snapshot = scope ? view?.snapshot : undefined
  const coach = snapshot?.answers.gender === 'Masculino' ? 'Leo' : 'Sofía'
  const apply = async (action: Action) => {
    if (snapshot)
      await send({
        type: 'planner',
        revision: snapshot.revision,
        action,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      })
  }
  const panel = view && !accessUnverified ? <AccountPanel view={view} token={token} send={send} logout={logout}
    photoExport={photoExportKey ? exportPhotos : undefined} /> : null
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [view?.status, snapshot?.step, snapshot?.active?.monday, snapshot?.draft?.monday])
  return (
    <main>
      <header className="top">
        <Brand />
        <span className="badge">{laboratory ? 'Laboratorio' : 'Privado'}</span>
        {snapshot && (
          <button className="icon" aria-label="Mi perfil" onClick={() => open(true)}>
            <UserRound size={21} />
          </button>
        )}
      </header>
      <Updates busy={busy} />
      {error && <p role="alert">{error}</p>}
      {accessUnverified && <p role="alert">No pudimos verificar tu acceso a la familia.</p>}
      {pendingSync && holder && <p role="status">{pendingSync}</p>}
      {purgeIssue && (
        <p role="alert">
          Se eliminó la cuenta. Revisa el almacenamiento local de este dispositivo.
        </p>
      )}
      {view === undefined ? (
        <p role="status">Preparando tu cuenta…</p>
      ) : !view ? (
        <section className="access">
          <div className="hero intro">
            <Portrait coach="Sofía" />
            <h1>
              Tu ritmo.
              <br />
              <em>Tu fuerza.</em>
            </h1>
            <p className="kicker">En casa o en el gym</p>
          </div>
          <section className="panel welcome">
            <p className="eyebrow">{token ? 'Invitación recibida' : 'Acceso privado'}</p>
            <h2>{laboratory ? 'Cuentas de prueba' : 'Bienvenido a HomeGym'}</h2>
            {import.meta.env.MODE === 'lab' ? (
              <>
                <p>
                  Solo datos ficticios. Alex administra HomeGym. Los demás perfiles necesitan su
                  invitación.
                </p>
                <label>
                  Cuenta simulada
                  <select value={identity} onChange={(e) => choose(e.target.value)}>
                    {labProfiles.map((p) => (
                      <option key={p.sub} value={p.sub}>
                        {p.name} · {p.email}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <p>Usa la cuenta de Google con la que recibiste la invitación.</p>
            )}
            <button className="large primary" disabled={busy} onClick={() => void enter()}>
              {laboratory ? 'Entrar al laboratorio' : 'Continuar con Google'} <ArrowUpRight />
            </button>
            {laboratory && <small>Los datos se eliminan al reiniciar el servidor.</small>}
          </section>
        </section>
      ) : accessUnverified ? (
        <section className="panel">
          <button className="large secondary" onClick={() => revalidate('denied')}>Volver a verificar el acceso</button>
          <button className="row" onClick={logout}>Cerrar sesión</button>
        </section>
      ) : !snapshot ? (
        panel
      ) : snapshot.active ? (
        <Dashboard
          journalRemote={journalRemote}
          readPhotoDates={PrivatePhotos && scope && Number.isInteger(photoAge) && photoAge >= 18 && photoAge <= 110
            ? readPhotoDates : undefined}
          photos={PrivatePhotos && scope && (snapshot.answers.age ?? 0) >= 18
            ? <Suspense fallback={<p role="status">Cargando Fotos de Progreso…</p>}>
              <PrivatePhotos request={photoRemote} />
            </Suspense>
            : undefined}
          key={JSON.stringify([scopeKey, snapshot.active.monday])}
          recover={proposal => withUnstarted(snapshot, proposal, async () => {
            await send({ type: 'reschedule', proposal, revision: snapshot.revision, confirm: true })
          })}
          advance={async action => {
            await send({ ...action, revision: snapshot.revision })
          }}
          snapshot={snapshot}
          plan={snapshot.active}
          apply={apply}
          busy={busy}
          coach={coach}
          family={panel}
          archive={<PastWeeks profileId={snapshot.profile.id} remote={journalRemote} />}
          account={view}
        />
      ) : snapshot.draft ? (
        <Preview
          key={scopeKey}
          snapshot={snapshot}
          plan={snapshot.draft}
          coach={coach}
          busy={busy}
          apply={apply}
        />
      ) : (
        <Questionnaire
          key={scopeKey}
          accountUnit={view?.weightUnit ?? 'lb'}
          snapshot={snapshot}
          busy={busy}
          onAction={apply}
          onExit={logout}
          realAccount={!laboratory}
        />
      )}
      {profile && view && !accessUnverified && (
        <Modal title="Mi perfil" close={() => open(false)}>
          <h3>{view.name}</h3>
          {view.status === 'active' && <>
            <WeightSelector unit={view.weightUnit ?? 'lb'} disabled={busy} change={unit => {
              const current = generation.current
              void send({ type: 'setWeightUnit', unit }).catch(() => {
                if (current === generation.current && currentHolder.current === holder)
                  report('No pudimos confirmar la unidad de peso. Revisa tu conexión.')
              })
            }} />
            {error && <p role="alert">{error}</p>}
          </>}
          <p className="eyebrow">Apariencia en este dispositivo</p>
          {['oscuro', 'claro', 'automático'].map((t) => (
            <button key={t} className="row" aria-pressed={theme === t} onClick={() => setTheme(t)}>
              {t[0].toUpperCase() + t.slice(1)} {theme === t && <Check />}
            </button>
          ))}
          {panel}
          {view.status === 'active' && (
            <button className="large secondary" onClick={logout} disabled={busy}>
              Cerrar sesión
            </button>
          )}
        </Modal>
      )}
    </main>
  )
}
