import { useEffect, useState } from 'react'
import type { Plan } from '../contracts'
import type { Support } from '../progress'
import { loadSupport, saveSupport } from '../reminders/demo-support'
import { Modal } from './Shared'

const options: Record<Support, string> = {
  '👏': 'Aplausos', '💪': 'Fuerza', '❤️': 'Corazón',
  '¡Buen trabajo!': '¡Buen trabajo!', '¡Vamos, tú puedes!': '¡Vamos, tú puedes!',
}

export function FamilySupport({ plan, target, name }: {
  plan: Plan; target: 'luis' | 'carla'; name: string
}) {
  const { profileId, monday } = plan
  const [value, set] = useState(() => loadSupport(profileId, monday, target))
  const [opened, open] = useState(false)
  const [error, fail] = useState(false)
  useEffect(() => {
    const refresh = () => set(loadSupport(profileId, monday, target))
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [profileId, monday, target])

  function choose(next?: Support) {
    try {
      saveSupport(profileId, monday, target, next)
      set(next)
      open(false)
    } catch { fail(true) }
  }
  return <>
    <button type="button" className="row" onClick={() => { fail(false); open(true) }}>
      {value ? 'Cambiar ánimo para ' : 'Animar a '}{name}
    </button>
    <small role="status">{value && <>Para {name} · {value}</>}</small>
    {opened && <Modal title={'Animar a ' + name} close={() => open(false)}>
      <p>Elige una reacción o un mensaje para esta semana. Solo se guarda en esta demo.</p>
      {(Object.keys(options) as Support[]).map(option =>
        <button key={option} type="button" className="row" aria-pressed={value === option}
          onClick={() => choose(option)}>
          {option !== options[option] && <span aria-hidden="true">{option}</span>}
          {options[option]}
        </button>)}
      {value && <button type="button" className="row" onClick={() => choose()}>Quitar ánimo</button>}
      {error && <p role="alert">No se pudo guardar el cambio. Revisa el almacenamiento de tu navegador.</p>}
    </Modal>}
  </>
}
