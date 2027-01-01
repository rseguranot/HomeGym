import { expect, type APIRequestContext } from '@playwright/test'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'
import { example } from '../domain/example'

async function account(request: APIRequestContext, origin: string, sub: string) {
  const login = await request.post(origin + '/session', { headers: { origin }, data: { sub } })
  await expect(login).toBeOK()
  const headers = { origin, authorization: 'Bearer ' + (await login.json()).key }
  return async (data: AccountCommand): Promise<AccountResult> => {
    const response = await request.post(origin + '/account', { headers, data })
    await expect(response).toBeOK()
    return response.json()
  }
}

export async function prepareJulia(request: APIRequestContext, origin: string) {
  const owner = await account(request, origin, 'lab-alex')
  const admin = await account(request, origin, 'lab-julia')
  const invite = await owner({ type: 'invite', role: 'admin', email: 'julia@example.test' })
  await admin({ type: 'acceptInvite', token: invite.invitationToken!, age: example.age })
  const family = await admin({ type: 'createFamily', name: 'Caobas', household: 'Casa' })
  const draft = await admin({
    type: 'planner', revision: family.view.snapshot!.revision, timeZone: 'America/Santo_Domingo',
    action: { type: 'generate', answers: example },
  })
  const { view } = await admin({
    type: 'planner', revision: draft.view.snapshot!.revision, action: { type: 'accept' },
  })
  return { admin, view }
}
