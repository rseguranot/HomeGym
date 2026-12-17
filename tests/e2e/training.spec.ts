import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

declare const trainingLab: typeof import('../integration/training-lab')

test('sesión sin conexión y recuperación local en el mismo origen', async ({
  page,
  context,
  browserName,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'hg-entrenamiento-'))
  const out = join(dir, 'dist')
  mkdirSync(out)
  // El sitio de ensayo no se incluye en la APK ni expone métodos de prueba en la app.
  const server = createServer((req, res) => {
    const file = req.url === '/' ? 'index.html' : req.url?.slice(1)
    if (!file || !['index.html', 'sw.js', 'session.js'].includes(file)) {
      res.writeHead(404).end()
      return
    }
    res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : 'text/html')
    res.end(readFileSync(join(out, file)))
  })
  try {
    await build({
      entryPoints: ['tests/integration/training-lab.ts'],
      outfile: join(out, 'session.js'),
      bundle: true,
      format: 'iife',
      globalName: 'trainingLab',
      platform: 'browser',
    })
    writeFileSync(join(out, 'index.html'), '<!DOCTYPE html><script src="/session.js"></script>')
    execFileSync(process.execPath, [resolve('scripts/service-worker.mjs')], {
      cwd: dir,
      windowsHide: true,
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw new Error('Servidor local no disponible')
    await page.goto('http://127.0.0.1:' + addr.port)
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready
    })
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
    const start = await page.evaluate(() => trainingLab.open())
    expect(start.mode.type).toBe('running')
    await expect(page.evaluate(() => trainingLab.open())).rejects.toThrow(/entrenamiento abierto/)
    await context.setOffline(true)
    server.close()
    server.closeAllConnections()
    const warm = start.kind === 'warmup' ? 30000 : 0
    const three = await page.evaluate((ms) => trainingLab.advance(ms), warm + 9000)
    expect(three.set?.coached).toBe(3)
    const peak = await page.evaluate(() => trainingLab.checkAudio())
    if (peak === null) {
      expect(browserName).toBe('webkit')
      expect(await page.evaluate(() => typeof OfflineAudioContext)).toBe('undefined')
      test
        .info()
        .annotations.push({
          type: 'audio',
          description: 'WebKit sin Web Audio. Se comprobó el modo silencioso.',
        })
    } else {
      expect(peak).toBeGreaterThan(0.005)
      expect(peak).toBeLessThan(1)
    }
    // Recarga forzada sin esperar un evento de cierre. El sitio se recupera desde la caché.
    await page.reload({ waitUntil: 'load' })
    const saved = await page.evaluate(() => trainingLab.open(-3600000))
    expect(saved.mode).toMatchObject({ type: 'paused', reason: 'closed' })
    expect(saved.activeMs).toBe(three.activeMs)
    expect(saved.set?.coached).toBe(3)
    const resumed = await page.evaluate(() => trainingLab.say('continuar', 'continuar-1'))
    expect(resumed.mode.type).toBe('running')
    expect(await page.evaluate(() => trainingLab.interrupt())).toEqual(['paused'])
    await page.evaluate(() => trainingLab.say('continuar', 'continuar-tras-pausa'))
    const stopped = await page.evaluate(() => trainingLab.say('me duele', 'molestia-1'))
    expect(stopped.mode).toMatchObject({ type: 'paused', reason: 'discomfort' })
    expect((await page.evaluate(() => trainingLab.advance(60000))).activeMs).toBe(three.activeMs)
    await page.evaluate(() => trainingLab.say('continuar', 'continuar-2'))
    const rest = await page.evaluate(() => trainingLab.advance(21000))
    expect(rest.kind).toBe('rest')
    expect(rest.set?.coached).toBe(10)
    const correction = await page.evaluate(() => trainingLab.say('hice ocho', 'corregir-1'))
    expect(correction.set?.corrected).toBe(8)
    expect((await page.evaluate(() => trainingLab.say('hice ocho', 'corregir-1'))).revision).toBe(
      correction.revision,
    )
    const closed = await page.evaluate(() => trainingLab.stop())
    expect(closed.errors).toBe(0)
    expect(closed.mode.type).toBe('paused')
    await context.setOffline(false)
    expect(await page.evaluate(() => trainingLab.verifySync())).toEqual({
      empty: null,
      fail: { sent: 0, failed: 1 },
      ok: { sent: 1, failed: 0 },
      repeat: { sent: 0, failed: 0 },
      attempts: 2,
      unique: 1,
    })
  } finally {
    await context.setOffline(false)
    if (server.listening) server.close()
    server.closeAllConnections()
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})
