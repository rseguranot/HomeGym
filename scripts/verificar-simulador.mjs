// Prueba aislada con datos ficticios y credenciales limitadas al origen de la pila.
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, webkit, expect } from '@playwright/test'

const outputs = JSON.parse(execFileSync('aws', ['cloudformation','describe-stacks','--profile','personal',
  '--region','us-east-1','--stack-name','HomeGym-Simulador','--query','Stacks[0].Outputs','--output','json'],
  { encoding: 'utf8' }))
const value = key => outputs.find(o => o.OutputKey === key).OutputValue
const domain = value('HostName')
assert.match(domain, /^[a-z0-9]+\.cloudfront\.net$/)
const origin = 'https://' + domain
const url = origin + '/simulador/'
const file = await readFile(join(process.env.LOCALAPPDATA, 'HomeGym', 'simulador.txt'), 'utf8')
const password = file.match(/^Clave: ([a-f0-9]{32})$/m)?.[1]
assert.ok(password, 'Falta el acceso local')
const status = async path => (await fetch(path, { method:'HEAD', redirect:'manual' })).status
for (const path of ['/', '/simulador/', '/media/plato-60.webp']) {
  assert.equal(await status(origin + path), 401)
}
assert.equal(await status('https://' + value('BucketName') + '.s3.us-east-1.amazonaws.com/site/index.html'), 403)
console.log('Acceso anónimo denegado en CloudFront y S3')
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    // WebKit en Windows no completó el desafío HTTP en modo sin ventana.
    // Inyectar la cabecera solo en este origen y bloquear toda salida externa.
    const page = await browser.newPage(engine === webkit ? {} : {
      httpCredentials: { username: 'homegym', password, origin }
    })
    if (engine === webkit) {
      const authorization = 'Basic ' + Buffer.from('homegym:' + password).toString('base64')
      await page.route('**/*', route => {
        if (new URL(route.request().url()).origin !== origin) return route.abort()
        return route.continue({ headers: { ...route.request().headers(), authorization } })
      })
    }
    page.setDefaultTimeout(25000)
    page.on('pageerror', e => console.error(e.message))
    page.on('response', r => { if (r.status() >= 400) console.log(r.status(),new URL(r.url()).pathname) })
    assert.equal((await page.goto(url)).status(), 200)
    const app = page.frameLocator('iframe[title="HomeGym"]')
    await page.getByRole('button', { name:'Abrir ejemplo con Ana' }).click()
    await app.getByRole('button', { name:'Aceptar mi plan' }).click()
    await app.getByRole('button', { name:'Mis recordatorios' }).click()
    await expect(app.getByRole('checkbox', { name:'Entrenamiento' })).toBeChecked()
    await expect(app.getByRole('checkbox', { name:'Desayuno' })).not.toBeChecked()
    await app.getByRole('button', { name:'Cerrar', exact:true }).click()
    await app.getByRole('button', { name:'Progreso', exact:true }).click()
    await expect(app.getByText('0 de 3 sesiones completadas', { exact:true })).toBeVisible({ timeout:15000 })
    await expect(app.getByText('0 de 35 comidas registradas', { exact:true })).toBeVisible({ timeout:15000 })
    await app.getByRole('button', { name:'Hablar con Sofía' }).click()
    const dialog = app.getByRole('dialog')
    await dialog.getByLabel('Pregunta sobre tu plan').fill('¿Cómo voy esta semana?')
    await dialog.getByRole('button', { name:'Consultar', exact:true }).click()
    await expect(dialog.getByRole('status')).toContainText('0 de 3 sesiones completadas')
    await dialog.getByRole('button', { name:'Cerrar', exact:true }).click()
    await app.getByRole('button', { name:'Alimentación', exact:true }).click()
    const list = app.getByRole('list', { name:'Comidas del día' })
    await expect(list.getByRole('listitem')).toHaveCount(5, {timeout:15000})
    await expect.poll(() => list.locator('img').evaluateAll(images =>
      images.filter(img => img.naturalWidth > 0).length), {timeout:15000}).toBeGreaterThan(0)
    await page.goto(origin + '/')
    await page.getByRole('button', { name:'Entrenamiento', exact:true }).waitFor()
    console.log(engine.name(), 'semana, comidas, fotos y vista directa verificadas', url)
  } finally {
    await browser.close()
  }
}
