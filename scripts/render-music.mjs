// Genera una copia de referencia, sin reproducirla en el dispositivo.
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const script = await build({
  entryPoints: ['src/training/music.ts'],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  globalName: 'homegym',
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.addScriptTag({ content: script.outputFiles[0].text })
  const rate = 24000
  const data = await page.evaluate(async (sampleRate) => {
    const audio = new OfflineAudioContext(1, sampleRate * 16, sampleRate)
    const music = homegym.createMusic(audio)
    music.play('work', 1)
    const rendered = await audio.startRendering()
    const samples = rendered.getChannelData(0)
    const peak = samples.reduce((p, v) => Math.max(p, Math.abs(v)), 0)
    if (!(peak > 0.01 && peak < 1)) throw new Error('Audio vacío o saturado')
    const pcm = new DataView(new ArrayBuffer(samples.length * 2))
    samples.forEach((v, i) => pcm.setInt16(i * 2, Math.round(v * 32767), true))
    let text = ''
    const bytes = new Uint8Array(pcm.buffer)
    for (let i = 0; i < bytes.length; i += 8192)
      text += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(text)
  }, rate)
  const pcm = Buffer.from(data, 'base64')
  const wav = Buffer.alloc(44 + pcm.length)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(pcm.length, 40)
  pcm.copy(wav, 44)
  const hash = createHash('sha256').update(wav).digest('hex')
  const path = 'private/music/training-120-' + hash.slice(0, 12) + '.wav'
  await mkdir('private/music', { recursive: true })
  await writeFile(path, wav)
  console.log(path, hash)
} finally {
  await browser.close()
}
