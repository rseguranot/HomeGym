import { createPhotoAwsClient } from './photos/aws-client'
import { progressPhotos } from './photos'
import { createPhotoTransport } from './photos/transport'
import { dynamoStore } from './store'

const maxRunMs = 45_000
const finalMarginMs = 5_000

function configure() {
  const { PROGRESS_PHOTO_CLEANUP, PROGRESS_PHOTOS_BUCKET, PROGRESS_PHOTO_DELETE_ROLE_ARN,
    AWS_REGION, TABLE_NAME } = process.env
  if (PROGRESS_PHOTO_CLEANUP !== 'enabled') return undefined
  if (!PROGRESS_PHOTOS_BUCKET || !PROGRESS_PHOTO_DELETE_ROLE_ARN || !AWS_REGION || !TABLE_NAME)
    throw new Error('Falta la configuración del limpiador de fotos.')
  const bucket = PROGRESS_PHOTOS_BUCKET
  const roleArn = PROGRESS_PHOTO_DELETE_ROLE_ARN
  const client = createPhotoAwsClient({ region: AWS_REGION, bucket, roleArn, allowedActions: ['DeleteObject'] })
  const transport = createPhotoTransport({ enabled: true, bucket, roleArn, client })
  return progressPhotos(dynamoStore(TABLE_NAME), transport).retryPending
}

const retryPending = configure()

export async function handler(_event: unknown, context: { getRemainingTimeInMillis(): number }) {
  if (!retryPending) return { status: 'disabled' }
  const remaining = context.getRemainingTimeInMillis()
  if (!Number.isSafeInteger(remaining) || remaining <= finalMarginMs) return { status: 'deferred' }
  const deadline = Date.now() + Math.min(maxRunMs, remaining - finalMarginMs)
  try {
    const { pendingProfiles } = await retryPending({ deadline })
    return { status: 'ran', pendingProfiles }
  } catch {
    throw new Error('No se completó la limpieza de fotos de esta ejecución.')
  }
}
