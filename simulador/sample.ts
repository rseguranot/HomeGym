import type { Answers, Snapshot } from '../src/contracts'

const answers: Answers = {
  age: 28,
  gender: 'Femenino',
  goal: 'Ganar fuerza',
  focusAreas: ['Abdomen', 'Pecho'],
  level: 'Principiante',
  days: [0, 2, 4],
  time: '07:30',
  minutes: 20,
  location: 'Casa',
  equipment: ['Sin equipo'],
  limitations: ['Sin restricciones'],
  diet: 'Variada',
  allergies: ['Ninguna'],
  motivation: 'Dame ánimo',
}

function newProfile(state: Snapshot) {
  return (
    state.revision === 0 &&
    state.step === 0 &&
    !state.draft &&
    !state.active &&
    !Object.keys(state.answers).length
  )
}

// Solo para el entorno de prueba. La aceptación se hace desde la vista previa real.
export async function exampleWeek() {
  if (import.meta.env.MODE === 'lab') {
    const { login, restoreAccount, sendCommand } = await import('../src/data/accountClient')
    if (await restoreAccount()) return false
    await login('lab-alex')
    let view = (await sendCommand({ type: 'view' })).view
    if (view.status === 'needsFamily')
      view = (await sendCommand({ type: 'createFamily', name: 'Demo', household: 'Casa' })).view
    if (view.status === 'active' && view.snapshot && newProfile(view.snapshot)) {
      await sendCommand({
        type: 'planner',
        revision: view.snapshot.revision,
        timeZone: 'America/Santo_Domingo',
        action: { type: 'generate', answers },
      })
    }
  } else {
    if (import.meta.env.VITE_ACCOUNT_API) return false
    const { planner } = await import('../src/data/planner')
    if (await planner.restore()) return false
    const state = await planner.open('ana', 'ana@example.test')
    if (newProfile(state)) await planner.apply(state, { type: 'generate', answers })
  }
  return true
}
