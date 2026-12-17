import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../../server/api'
import { memoryStore, dynamoStore } from '../../server/store'
import { googleIdentity } from '../../server/identity'
import { execute } from '../../server/accounts'
import { labProfiles } from '../../src/contracts/lab'
import type { AccountResult } from '../../src/contracts/accounts'

function setup(store = memoryStore(), allowCrossAccountRecovery?: boolean) {
  const origin = 'https://app.example.test'
  const api = createApi({
    store,
    ownerSub: labProfiles[0].sub,
    allowTeens: true,
    allowCrossAccountRecovery,
    origin,
    execute,
    authenticate: async (sub) => {
      const p = labProfiles.find((x) => x.sub === sub)
      if (!p) throw new Error('secreto')
      return p
    },
  })
  const post = async (index: number, cmd: unknown, extra: Record<string, string> = {}) => {
    const response = await api({
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        authorization: 'Bearer ' + labProfiles[index]?.sub,
        ...extra,
      },
      body: JSON.stringify(cmd),
    })
    expect(response.headers['cache-control']).toContain('no-store')
    return { status: response.statusCode, data: JSON.parse(response.body) as AccountResult }
  }
  return post
}
describe('API familiar', () => {
  it('oculta recuperación cruzada por defecto y mantiene invitaciones y reingreso con el mismo Google', async () => {
    const store = memoryStore()
    const lab = setup(store, true)
    const pilot = setup(store)
    await pilot(0, { type: 'createFamily', name: 'Los Robles', household: 'Centro' })
    const invite = (i: number) => pilot(0, { type: 'invite', role: 'member', email: labProfiles[i].email })
    const accept = (i: number, token?: string) => pilot(i, { type: 'acceptInvite', token, age: 27 })
    const original = await accept(1, (await invite(1)).data.invitationToken)
    await invite(3)
    const request = { type: 'requestRecovery', previousEmail: labProfiles[1].email }
    expect((await lab(2, request)).data.view).toMatchObject({ status: 'invitedOnly', recoveryAvailable: true })
    const pending = (await lab(0, { type: 'view' })).data.view
    const [row] = pending.recoveries!
    expect(pending.recoveryAvailable).toBe(true)
    const approval = { type: 'approveRecovery', requestId: row.id, identityChecked: true }

    const blocked = { status: 403, data: { error: 'La recuperación entre cuentas no está habilitada.' } }
    await expect(pilot(4, request)).resolves.toEqual(blocked)
    await expect(pilot(0, approval)).resolves.toEqual(blocked)
    expect((await pilot(4, { ...request, allowCrossAccountRecovery: true })).status).toBe(400)
    for (const i of [0, 1, 2]) {
      const { data: { view } } = await pilot(i, { type: 'view' })
      expect(view).not.toHaveProperty('recoveries')
      expect(view).not.toHaveProperty('recoveryAvailable')
    }
    expect((await lab(0, { type: 'view' })).data.view.recoveries).toEqual([row])
    expect((await pilot(0, { type: 'view' })).data.view.invitations).toEqual(pending.invitations)
    expect((await pilot(1, { type: 'leave', confirm: true })).data.view.status).toBe('inactive')
    const returned = await accept(1, (await invite(1)).data.invitationToken)
    expect(returned.status).toBe(200)
    expect(returned.data.view.snapshot).toEqual(original.data.view.snapshot)
    expect((await pilot(2, { type: 'view' })).data.view.status).toBe('invitedOnly')
  })

  it('verifica identidad federada y origen, rechaza comandos con actor, grupo o permisos añadidos', async () => {
    const claims = {
      sub: crypto.randomUUID(),
      email: 'Ana@example.test',
      email_verified: true,
      identities: [{ providerName: 'Google', providerType: 'Google' }],
    }
    expect(googleIdentity(claims).email).toBe('ana@example.test')
    for (const invalid of [
      { email_verified: false },
      { identities: [] },
      { sub: 'correo' },
      { identities: [{ providerName: 'otro' }] },
    ]) {
      expect(() => googleIdentity({ ...claims, ...invalid })).toThrow()
    }
    const post = setup()
    expect((await post(0, { type: 'view' }, { origin: 'https://otro.example.test' })).status).toBe(403)
    expect((await post(0, { type: 'view' }, { authorization: 'Bearer invalido' })).status).toBe(401)
    for (const command of [
      { type: 'view', role: 'owner' },
      { type: 'invite', role: 'member', email: 'a@example.test', familyId: 'otro' },
      { type: 'delete', confirm: false },
      { type: 'planner', revision: 1, action: { type: 'accept', profileId: 'x' } },
    ]) {
      expect((await post(0, command)).status).toBe(400)
    }
  })
  it('dos altas simultáneas ocupan un único cupo y se respeta la cuenta indicada', async () => {
    const post = setup()
    const family = await post(0, { type: 'createFamily', name: 'Los Robles', household: 'Centro' })
    expect(family.status).toBe(200)
    async function invite(i: number) {
      const invitation = await post(0, { type: 'invite', role: 'member', email: labProfiles[i].email })
      expect(invitation.status).toBe(200)
      return { type: 'acceptInvite', token: invitation.data.invitationToken, age: 27 }
    }
    for (const i of [1, 2, 3]) expect((await post(i, await invite(i))).status).toBe(200)
    const a = await invite(4),
      b = await invite(5)
    expect((await post(5, a)).status).not.toBe(200)
    const results = await Promise.all([post(4, a), post(5, b)])
    expect(results.filter((x) => x.status === 200)).toHaveLength(1)
    const state = (await post(0, { type: 'view' })).data.view
    expect(state.family?.members).toHaveLength(5)
    expect(JSON.stringify(state)).not.toContain(a.token)
    expect((await post(4, a)).status).not.toBe(200)
  })
  it('el adaptador Dynamo comprueba todas las lecturas y reintenta conflictos con datos nuevos', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ Item: { pk: 'a', rev: '1', value: 2 } })
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce({
        name: 'TransactionCanceledException',
        CancellationReasons: [{ Code: 'TransactionConflict' }],
      })
      .mockResolvedValueOnce({ Item: { pk: 'a', rev: '2', value: 4 } })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
    const store = dynamoStore('test', { send } as never)
    await store.run(async (tx) => {
      const n = await tx.get<number>('a')
      tx.put('b', n)
    })
    expect(send.mock.calls[5][0].input.TransactItems).toMatchObject([
      { ConditionCheck: { Key: { pk: 'a' }, ExpressionAttributeValues: { ':rev': '2' } } },
      { Put: { Item: { pk: 'b', value: 4 }, ConditionExpression: 'attribute_not_exists(pk)' } },
    ])
  })
})
