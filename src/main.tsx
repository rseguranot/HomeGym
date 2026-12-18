import { ProfileSettings } from './ui/ProfileSettings'
import { clearAndroid } from './reminders/android'
import { lazy, Suspense, useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowUpRight, Check, ChevronRight, UserRound } from 'lucide-react'
import '@fontsource-variable/manrope/index.css'
import '@fontsource/barlow-condensed/latin-800-italic.css'
import './style.css'
import type { Action, Snapshot } from './contracts'
import { planner, type WeekChange } from './data/planner'
import type { Recovery } from './domain/recovery'
import Questionnaire from './ui/questionnaire/Questionnaire'
import { Preview, Dashboard } from './ui/Week'
import { Modal, Portrait, Brand } from './ui/Shared'
import { Updates } from './updates/Updates'

function App() {
  const [state, set] = useState<Snapshot | null>()
  const [busy, lock] = useState(false)
  const [error, report] = useState('')
  const [profile, show] = useState(false)
  const [theme, themeSet] = useState(() => {
    try {
      return localStorage.getItem('hg-theme') || 'oscuro'
    } catch {
      return 'oscuro'
    }
  })
  const active = useRef(false)
  const sessionVersion = useRef(0)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('hg-theme', theme)
    } catch {
      /* Solo en memoria si el navegador restringe almacenamiento. */
    }
  }, [theme])
  useEffect(() => {
    const version = sessionVersion.current
    function changed(event: StorageEvent) {
      if (event.key === 'hg-session-change') {
        sessionVersion.current++
        show(false)
        set(null)
        report('La sesión cambió en otra pestaña. Elige de nuevo tu perfil.')
      }
    }
    window.addEventListener('storage', changed)
    void planner.restore().then(snapshot => {
      if (version === sessionVersion.current) set(snapshot)
    }).catch((e) => {
      if (version !== sessionVersion.current) return
      report(e.message)
      set(null)
    })
    return () => {
      sessionVersion.current++
      window.removeEventListener('storage', changed)
    }
  }, [])
  function notifySession() {
    try {
      // Cada apertura o salida debe producir un evento incluso con el reloj congelado.
      const signal = crypto.getRandomValues(new Uint32Array(4)).join('-')
      localStorage.setItem('hg-session-change', signal)
    } catch {
      /* IndexedDB valida la sesión al guardar. */
    }
  }
  async function enter(id: string, email: string) {
    const snapshot = await planner.open(id, email)
    notifySession()
    return snapshot
  }
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [state?.profile.id, state?.step, state?.active, state?.draft?.monday])
  async function run(job: () => Promise<Snapshot | null>) {
    if (active.current) return
    active.current = true
    const version = sessionVersion.current
    lock(true)
    report('')
    try {
      const snapshot = await job()
      if (version === sessionVersion.current) set(snapshot)
    } catch (e) {
      if (version !== sessionVersion.current) return
      report(e instanceof Error ? e.message : 'No se pudo guardar. Intenta otra vez.')
      throw e
    } finally {
      active.current = false
      lock(false)
    }
  }
  const apply = (action: Action | WeekChange | Recovery) => run(() => planner.apply(state!, action))
  const exit = () => {
    show(false)
    void run(async () => {
      await planner.logout()
      await clearAndroid().catch(() => report('No se pudieron retirar los avisos. Revisa los permisos de Android.'))
      notifySession()
      return null
    }).catch(() => {})
  }
  const coach = state?.answers.gender === 'Masculino' ? 'Leo' : 'Sofía'
  return (
    <main>
      <header className="top">
        <Brand />
        <span className="badge">Demo</span>
        {state && (
          <button className="icon" aria-label="Mi perfil" onClick={() => show(true)}>
            <UserRound size={21} />
          </button>
        )}
      </header>
      <Updates busy={busy} />
      {error && (
        <div className="error" role="alert">
          {error} <button onClick={() => location.reload()}>Recargar</button>
        </div>
      )}
      {state === undefined ? (
        <p role="status">Preparando tu semana…</p>
      ) : !state ? (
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
            <p className="eyebrow">Invitación de prueba</p>
            <h2>Elige un perfil</h2>
            <p>
              Explora una semana personalizada con datos ficticios. Tu avance se guarda en este
              dispositivo.
            </p>
            {planner.profiles.map((p, i) => (
              <button
                key={p.id}
                disabled={busy}
                className={'large ' + (i ? 'secondary' : 'primary')}
                onClick={() => void run(() => enter(p.id, p.email)).catch(() => {})}
              >
                Entrar como {p.name} <ArrowUpRight />
              </button>
            ))}
            <small>Acceso simulado · Sin cuenta de Google</small>
            <details>
              <summary>Probar una invitación incorrecta</summary>
              <button
                className="row"
                disabled={busy}
                onClick={() => void run(() => enter('ana', 'juan@example.test')).catch(() => {})}
              >
                Usar la invitación de Ana como Juan <ChevronRight size={18} />
              </button>
            </details>
          </section>
        </section>
      ) : state.active ? (
        <Dashboard key={state.profile.id + state.active.monday} advance={apply} recover={apply} snapshot={state} plan={state.active} coach={coach} busy={busy} apply={apply} />
      ) : state.draft ? (
        <Preview snapshot={state} plan={state.draft} coach={coach} apply={apply} busy={busy} />
      ) : (
        <Questionnaire snapshot={state} busy={busy} onAction={apply} onExit={exit} />
      )}
      {state && profile && (
        <Modal title="Mi perfil" close={() => show(false)}>
          <h3>{state.profile.name}</h3>
          <p>Perfil ficticio · {state.profile.email}</p>
          <ProfileSettings key={state.profile.id} profileId={state.profile.id} />
          <p className="eyebrow">Apariencia en este dispositivo</p>
          {['oscuro', 'claro', 'automático'].map((t) => (
            <button key={t} className="row" aria-pressed={theme === t} onClick={() => themeSet(t)}>
              {t[0].toUpperCase() + t.slice(1)} {theme === t && <Check />}
            </button>
          ))}
          <button className="large secondary" disabled={busy} onClick={exit}>
            Cerrar sesión <ChevronRight />
          </button>
          <small>HomeGym {__VERSION__} · Simulación local</small>
        </Modal>
      )}
    </main>
  )
}
declare const __HOMEGYM_TARGET__: 'demo' | 'lab' | 'pilot'

const root = createRoot(document.getElementById('root')!)
if (__HOMEGYM_TARGET__ !== 'demo') {
  const Accounts = lazy(() => import('./ui/AccountApp'))
  root.render(
    <Suspense fallback={<p>Cargando HomeGym…</p>}>
      <Accounts />
    </Suspense>,
  )
} else root.render(<App />)
