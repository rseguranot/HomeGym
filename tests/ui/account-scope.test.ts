import { describe, expect, it } from 'vitest'
import type { AccountView, Role } from '../../src/contracts/accounts'
import { classifyAccountView, sameAccountScope, type AccountScope } from '../../src/ui/account-scope'

const identity = { name: 'Ana', email: 'ana@example.test' }
const scope: AccountScope = { profileId: 'ana', familyId: 'ceibas', householdId: 'casa', role: 'member' }

function active(role: Role = 'member'): AccountView {
  return {
    ...identity, status: 'active', role,
    snapshot: { profile: { ...identity, id: 'ana' }, answers: {}, revision: 0, step: 0 },
    family: {
      id: 'ceibas', name: 'Ceibas',
      households: [{ id: 'casa', name: 'Casa' }, { id: 'patio', name: 'Patio' }],
      members: [
        { id: 'eva', name: 'Eva', role: 'member', householdId: 'patio' },
        { id: 'ana', name: 'Ana', role, householdId: 'casa' },
      ],
    },
  }
}

describe('Ámbito de la cuenta', () => {
  it.each(['owner', 'admin', 'member'] as const)('confirma el rol %s y el hogar de la persona titular', role => {
    expect(classifyAccountView(active(role))).toEqual({ kind: 'confirmed', scope: { ...scope, role } })
  })

  it.each(['invitedOnly', 'needsFamily', 'inactive'] as const)('distingue la vista %s sin plan ni grupo', status => {
    expect(classifyAccountView({ ...identity, status })).toEqual({ kind: 'public', status })
  })

  it.each([
    ['rol ausente', (view: AccountView) => { delete view.role }],
    ['rol incoherente', (view: AccountView) => { view.role = 'admin' }],
    ['perfil ausente', (view: AccountView) => { delete view.snapshot }],
    ['perfil vacío', (view: AccountView) => { view.snapshot!.profile.id = '' }],
    ['familia ausente', (view: AccountView) => { delete view.family }],
    ['familia sin identificador', (view: AccountView) => { view.family!.id = ' ' }],
    ['integrante ausente', (view: AccountView) => { view.family!.members.pop() }],
    ['integrante duplicado', (view: AccountView) => { view.family!.members.push(view.family!.members[1]) }],
    ['hogar vacío', (view: AccountView) => { view.family!.members[1].householdId = '' }],
    ['hogar ajeno', (view: AccountView) => { view.family!.members[1].householdId = 'otro' }],
    ['hogar duplicado', (view: AccountView) => { view.family!.households.push(view.family!.households[0]) }],
  ] as const)('rechaza una vista activa con %s', (_, change) => {
    const view = active()
    change(view)
    expect(classifyAccountView(view)).toEqual({ kind: 'invalid' })
  })

  it('rechaza datos del plan o del grupo en una vista sin acceso', () => {
    const { snapshot, family } = active()
    expect(classifyAccountView({ ...identity, status: 'inactive', snapshot })).toEqual({ kind: 'invalid' })
    expect(classifyAccountView({ ...identity, status: 'invitedOnly', family })).toEqual({ kind: 'invalid' })
  })

  it('compara por contenido y detecta cambios de perfil, familia, hogar o rol', () => {
    expect(sameAccountScope(scope, { ...scope })).toBe(true)
    for (const change of [
      { profileId: 'eva' }, { familyId: 'palmas' }, { householdId: 'patio' }, { role: 'admin' as const },
    ]) expect(sameAccountScope(scope, { ...scope, ...change })).toBe(false)
  })
})
