import { expect, it, vi } from 'vitest'
import { example } from './example'

it('importa el planificador y conserva las listas en español sin Intl.ListFormat', async () => {
  const { generatePlan: native } = await import('../../src/domain/plan')
  const date = new Date(2026, 11, 14, 12)
  const answers = {
    ...example,
    location: 'Gimnasio',
    equipment: ['Mancuernas', 'Bandas', 'Máquinas'],
    limitations: ['Sin saltos', 'Sin ejercicios de piso'],
    focusAreas: ['Abdomen', 'Cintura', 'Pecho'],
    nextGoal: 'Ganar fuerza',
    homeObjects: ['Toalla', 'Pelota'],
    extraMotivation: ['Explícame por qué'],
  }
  const usual = native('ana', answers, 1, date)

  vi.stubGlobal('Intl', Object.create(Intl, { ListFormat: { value: undefined } }))
  vi.resetModules()
  try {
    const { generatePlan } = await import('../../src/domain/plan')
    const plan = generatePlan('ana', answers, 1, date)
    expect(plan.reason).toContain('con mancuernas, bandas y máquinas, sin saltos y sin ejercicios de piso.')
    expect(plan.reason).toContain('el abdomen, la cintura y el pecho.')
    expect(plan.reason).toContain('nos enfocaremos en ganar fuerza.')
    expect(plan.reason).toContain('(toalla y pelota)')
    expect(plan.reason).toContain('darte ánimo y explicarte para qué sirve cada ejercicio.')
    expect(plan).toEqual(usual)
  } finally {
    vi.unstubAllGlobals()
    vi.resetModules()
  }
})
