import {
  AdminDeleteUserCommand, AdminGetUserCommand, CognitoIdentityProviderClient, UserNotFoundException,
  type CognitoIdentityProviderClientConfig,
} from '@aws-sdk/client-cognito-identity-provider'
import { createCognitoErasureTransport } from './cognito-erasure-transport'

type Options = {
  userPoolId: string
  region: string
  requestHandler?: CognitoIdentityProviderClientConfig['requestHandler']
  credentials?: CognitoIdentityProviderClientConfig['credentials']
}

/** Instanciar solo para un pool con la guardia de alta activa. */
export function createCognitoErasureAws({ userPoolId, region, requestHandler, credentials }: Options) {
  if (!/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/.test(region) || !userPoolId.startsWith(region + '_')) {
    throw new Error('El pool y la región de la baja de Cognito no coinciden.')
  }
  const maxAttempts = 1
  const client = new CognitoIdentityProviderClient({
    region, maxAttempts, ignoreConfiguredEndpointUrls: true,
    ...(requestHandler && { requestHandler }),
    ...(credentials && { credentials }),
  })

  return createCognitoErasureTransport({
    userPoolId,
    userNotFoundException: UserNotFoundException,
    client: {
      maxAttempts,
      adminGetUser: input => client.send(new AdminGetUserCommand(input), { abortSignal: AbortSignal.timeout(15_000) }),
      adminDeleteUser: input => client.send(new AdminDeleteUserCommand(input), { abortSignal: AbortSignal.timeout(15_000) }),
    },
  })
}
