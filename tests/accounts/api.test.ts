import { describe, it, expect, vi } from 'vitest'
import { createApi } from '../../server/api'
import { memoryStore, dynamoStore } from '../../server/store'
import { googleIdentity } from '../../server/identity'
import { execute } from '../../server/accounts'
import { isCognitoSubRevoked, pendingCognitoErasures, stageCognitoErasure } from '../../server/accounts/cognito-erasure'
import { labProfiles } from '../../src/contracts/lab'
import type { AccountResult } from '../../src/contracts/accounts'

const erasurePool = 'us-east-1_ErasureFixture'
const federated = (index: number) => ({
  poolId: erasurePool, username: 'Google_fixture_' + (index === 3 ? 1 : index),
  sub: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'),
})

function setup(store = memoryStore(), allowCrossAccountRecovery?: boolean, cognitoErasurePoolId?: string) {
  const origin = 'https://app.example.test'
  const api = createApi({
    store,
    ownerSub: cognitoErasurePoolId ? federated(0).sub : labProfiles[0].sub,
    allowTeens: true,
    allowCrossAccountRecovery,
    cognitoErasurePoolId,
    origin,
    execute,
    authenticate: async (sub) => {
      const p = labProfiles.find((x) => x.sub === sub)
      if (!p) throw new Error('secreto')
      if (!cognitoErasurePoolId) return p
      const cognito = federated(labProfiles.indexOf(p))
      return { ...p, sub: cognito.sub, cognito }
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
  it('guarda el borrado explícito de una medida opcional del cuestionario', async () => {
    const post = setup()
    const { data } = await post(0, { type: 'createFamily', name: 'Los Robles', household: 'Centro' })
    const save = (revision: number, action: object) => post(0, {
      type: 'planner', revision, action: { type: 'save', step: 16, ...action },
    })
    const first = await save(data.view.snapshot!.revision, { answers: { age: 28, weightKg: 73, heightCm: 172 } })
    expect(first.status).toBe(200)
    const revision = first.data.view.snapshot!.revision
    expect((await save(revision, { answers: { weightKg: 75 }, clearMeasurement: 'weightKg' })).status).toBe(400)
    expect((await save(revision, { answers: {}, clearMeasurement: 'age' })).status).toBe(400)

    const cleared = await save(revision, { answers: {}, clearMeasurement: 'weightKg' })
    expect(cleared.status).toBe(200)
    expect((await save(revision, { answers: {}, clearMeasurement: 'heightCm' })).status).toBe(409)
    const record = (await post(0, { type: 'view' })).data.view.snapshot!
    expect(record.answers).toMatchObject({ age: 28, heightCm: 172 })
    expect(record.answers).not.toHaveProperty('weightKg')
  })

  it('encola la baja de Cognito junto con el borrado del perfil y bloquea el token y la reinscripción', async () => {
    const store = memoryStore()
    const post = setup(store, false, erasurePool)
    await post(0, { type: 'createFamily', name: 'Los Robles', household: 'Centro' })
    const invite = (i: number) => post(0, { type: 'invite', role: 'member', email: labProfiles[i].email })
    const accept = (i: number, token?: string) => post(i, { type: 'acceptInvite', token, age: 28 })
    const first = await accept(1, (await invite(1)).data.invitationToken)
    expect(first.status).toBe(200)
    expect((await post(1, { type: 'leave', confirm: true })).status).toBe(200)
    expect(await store.run(pendingCognitoErasures)).toEqual([])

    const deleted = await post(1, { type: 'delete', confirm: true })
    expect(deleted.status).toBe(200)
    expect(deleted.data.deletedProfileId).toBe(first.data.view.snapshot?.profile.id)
    const { poolId, username, sub } = federated(1)
    for (const cloudId of [poolId, username, sub]) expect(JSON.stringify(deleted.data)).not.toContain(cloudId)
    expect(await store.run(pendingCognitoErasures)).toHaveLength(1)
    expect(await store.run(tx => isCognitoSubRevoked(tx, poolId, sub))).toBe(true)
    expect((await post(1, { type: 'view' })).status).toBe(401)
    expect((await post(1, { type: 'delete', confirm: true })).status).toBe(401)
    expect((await accept(3, (await invite(3)).data.invitationToken)).status).toBe(409)
    expect((await post(3, { type: 'view' })).data.view.status).toBe('invitedOnly')
    expect(await store.run(pendingCognitoErasures)).toHaveLength(1)
  })

  it('revierte la baja si su nombre de Cognito pertenece a otra generación en cola', async () => {
    const store = memoryStore()
    const post = setup(store, false, erasurePool)
    await post(0, { type: 'createFamily', name: 'Los Robles', household: 'Centro' })
    const { data } = await post(0, { type: 'invite', role: 'member', email: labProfiles[1].email })
    const accepted = await post(1, { type: 'acceptInvite', token: data.invitationToken, age: 28 })
    expect(accepted.status).toBe(200)
    await store.run(tx => stageCognitoErasure(tx, federated(3), Date.now()))
    expect((await post(1, { type: 'delete', confirm: true })).status).toBe(409)
    expect((await post(1, { type: 'view' })).data.view.snapshot).toEqual(accepted.data.view.snapshot)
    expect(await store.run(tx => isCognitoSubRevoked(tx, erasurePool, federated(1).sub))).toBe(false)
  })

  it('solo acepta identidad de baja autenticada en el pool configurado', async () => {
    expect(() => setup(memoryStore(), true, erasurePool)).toThrow()
    const post = setup(memoryStore(), false, 'us-east-1_WrongPool')
    expect((await post(0, { type: 'view' })).status).toBe(401)
  })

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
