import { z } from 'zod'
import { canonicalCognitoUsername } from './cognito-erasure'

export interface CognitoSignupGuardOptions {
  userPoolId: string
  /** Consultar el bloqueo de este nombre con una lectura consistente. */
  isBlocked: (poolId: string, canonicalUsername: string) => Promise<boolean>
}

const poolId = z.string().max(55).regex(/^[\w-]+_[A-Za-z0-9]+$/)
const denied = () => new Error('No se pudo autorizar el alta de Cognito.')

export function createCognitoSignupGuard({ userPoolId, isBlocked }: CognitoSignupGuardOptions) {
  if (!poolId.safeParse(userPoolId).success) throw new Error('El pool de la guardia de alta de Cognito no es válido.')
  const eventSchema = z.object({
    triggerSource: z.literal('PreSignUp_ExternalProvider'),
    userPoolId: z.literal(userPoolId),
    userName: z.string().max(128),
  })

  return async <Event>(event: Event): Promise<Event> => {
    try {
      const { userName } = eventSchema.parse(event)
      const canonical = canonicalCognitoUsername(userName)
      if (await isBlocked(userPoolId, canonical) === false) return event
    } catch {
      // Cognito puede mostrar el mensaje de error del trigger. Ocultar los datos de la consulta.
      throw denied()
    }
    throw denied()
  }
}
