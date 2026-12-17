import { z } from 'zod'
import { CognitoJwtVerifier } from 'aws-jwt-verify'
import type { Identity } from '../src/contracts/accounts'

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
