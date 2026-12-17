import { z } from 'zod'
import { CognitoJwtVerifier } from 'aws-jwt-verify'
import type { Identity } from '../src/contracts/accounts'
import { canonicalCognitoUsername, type CognitoErasureIdentity } from './accounts/cognito-erasure'

export function accountVerifier(userPoolId: string, clientId: string) {
  return CognitoJwtVerifier.create({ userPoolId, tokenUse: 'id', clientId })
}
// Solo se usa después de verificar firma, emisor, aplicación, expiración y token_use.
const federation = z.object({
  sub: z.string().uuid(),
  email: z.string().trim().email().max(254),
  email_verified: z.literal(true),
  name: z.string().trim().min(1).max(128).optional(),
  identities: z
    .array(z.object({ providerName: z.literal('Google'), providerType: z.literal('Google') }))
    .length(1),
})
export function googleIdentity(verifiedClaims: unknown): Identity {
  const claims = federation.parse(verifiedClaims)
  return {
    sub: claims.sub,
    email: claims.email.toLowerCase(),
    name: claims.name ?? claims.email.split('@')[0],
  }
}

const cognitoClaims = z.object({
  iss: z.string(),
  token_use: z.literal('id'),
  'cognito:username': z.string(),
})

/** Recibe el payload devuelto por accountVerifier y el pool configurado en el servidor. */
export function googleIdentityWithCognito(
  verifiedClaims: unknown, poolId: string,
): Identity & { cognito: CognitoErasureIdentity } {
  const identity = googleIdentity(verifiedClaims)
  const { iss, 'cognito:username': username } = cognitoClaims.parse(verifiedClaims)
  const { issuer } = CognitoJwtVerifier.parseUserPoolId(poolId)
  const globalIssuer = issuer.replace('https://cognito-idp.', 'https://issuer-cognito-idp.')
  if (iss !== issuer && iss !== globalIssuer) throw new Error('La identidad no corresponde al pool configurado.')
  canonicalCognitoUsername(username)
  return { ...identity, cognito: { poolId, username, sub: identity.sub } }
}
