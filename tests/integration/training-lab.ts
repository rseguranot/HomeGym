// Este archivo solo entra en el sitio temporal de Playwright.
import { openWorkout } from '../../src/integration/workout'
import { createMusic } from '../../src/training/music'
import { generatePlan } from '../../src/domain/plan'
import { playback, trainingStore } from '../../src/training'
import { example } from '../domain/example'
import type { Snapshot } from '../../src/contracts'
const profile = { id: 'ficticio', name: 'Ana', email: 'ana@example.test' }
const snapshot: Snapshot = {
  profile,
  revision: 2,
  answers: example,
  step: 0,
  active: generatePlan(profile.id, example, 1, new Date(2026, 11, 16, 12)),
}
let now = Date.now()
let current: Awaited<ReturnType<typeof openWorkout>>
const day = snapshot.active!.days[0]
const failures: unknown[] = []
const frames: string[] = []
// WebKit para Windows puede no tener Web Audio. El reloj sigue disponible.
const output =
  typeof OfflineAudioContext === 'function' ? new OfflineAudioContext(1, 48000, 24000) : null
const music = output ? createMusic(output as unknown as AudioContext) : undefined
export async function checkAudio() {
  if (!output) return null
  const rendered = await output.startRendering()
  const samples = rendered.getChannelData(0)
  return samples.reduce((peak, n) => Math.max(peak, Math.abs(n)), 0)
}
function status() {
  const { mode, sets, activeMs, revision } = current.session
  return {
    mode,
    set: sets.at(-1),
    activeMs,
    revision,
    kind: playback(current.session)?.kind,
    errors: failures.length,
    volumes: current.volumes,
  }
}
export async function open(clockCorrection = 0) {
  now += clockCorrection
  current = await openWorkout({
    snapshot,
    profileId: profile.id,
    date: day.date,
    deviceId: 'test',
    music,
    clock: () => now,
    manual: true,
    render: (session) => { frames.push(session.mode.type) },
    onError: (e) => failures.push(e),
  })
  // El navegador de prueba no utiliza altavoces ni micrófono.
  await current.setVolumes({ voice: 0, music: 0.25 })
  return status()
}
export async function interrupt() {
  frames.length = 0
  const pending = current.tick()
  const pause = current.command({ type: 'discomfort' })
  await Promise.all([pending, pause])
  return [...frames]
}
export async function advance(ms: number) {
  now += ms
  await current.tick()
  return status()
}
export async function say(text: string, id: string) {
  await current.transcript(text, id)
  return status()
}
export async function stop() {
  await Promise.all([current.close(), current.close()])
  return status()
}
export async function verifySync() {
  const ids: string[] = []
  const empty = await trainingStore.restore('otro', day.workout!.id, now)
  const fail = await trainingStore.sync(profile.id, async (item) => {
    ids.push(item.idempotencyKey)
    throw new Error('Respuesta perdida')
  })
  const ok = await trainingStore.sync(profile.id, async (item) => {
    ids.push(item.idempotencyKey)
  })
  const repeat = await trainingStore.sync(profile.id, async (item) => {
    ids.push(item.idempotencyKey)
  })
  return { empty, fail, ok, repeat, attempts: ids.length, unique: new Set(ids).size }
}
