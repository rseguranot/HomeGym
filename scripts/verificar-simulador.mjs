// La demo debe abrir sin credenciales y el origen directo debe permanecer privado.
import { execFileSync } from 'node:child_process'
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
const status = async path => (await fetch(path, { method:'HEAD', redirect:'manual' })).status
for (const path of ['/', '/simulador/', '/media/plato-60.webp', '/media/q-zonas-8.webp',
  '/media/q-objetos-5.webp', '/media/q-frutas-0.webp', '/media/q-viveres-6.webp', '/media/q-otros-16.webp']) {
  assert.equal(await status(origin + path), 200)
}
assert.equal(await status('https://' + value('BucketName') + '.s3.us-east-1.amazonaws.com/site/index.html'), 403)
assert.equal(await status(origin + '/private/simulador.txt'), 404)
console.log('Demo sin contraseña, rutas ajenas bloqueadas y S3 privado')
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage()
    await page.clock.setFixedTime(new Date(2026, 11, 15, 6))
    page.setDefaultTimeout(25000)
    page.on('pageerror', e => console.error(e.message))
    page.on('response', r => { if (r.status() >= 400) console.log(r.status(),new URL(r.url()).pathname) })
    assert.equal((await page.goto(url)).status(), 200)
    const app = page.frameLocator('iframe[title="HomeGym"]')
    await page.getByRole('button', { name:'Abrir ejemplo con Ana' }).click()
    await app.getByRole('button', { name:'Aceptar mi plan' }).click()
    const button = name => app.getByRole('button', { name, exact:true })
    await button('Mi perfil').click()
    await app.getByLabel('Unidad de peso').selectOption('kg')
    await button('Cerrar').click()
    await button('Entrenamiento').click()
    await button('Biblioteca de ejercicios').click()
    await app.getByRole('searchbox').fill('sentadilla')
    await expect(app.getByRole('dialog')).toContainText(/sentadilla/i)
    await button('Cerrar').click()
    await button('Inicio').click()
    await button('Mis recordatorios').click()
    await expect(app.getByRole('checkbox', { name:'Cierre semanal' })).toBeChecked()
    for (const name of ['Peso semanal', 'Medidas mensuales']) {
      const control = app.getByRole('checkbox', { name, exact:true })
      await expect(control).toBeVisible()
      await expect(control).not.toBeChecked()
    }
    await expect(app.getByRole('checkbox', { name:'Avisos con la app cerrada' })).toHaveCount(0)
    await expect(app.getByRole('checkbox', { name:'Entrenamiento' })).toBeChecked()
    await expect(app.getByRole('checkbox', { name:'Desayuno' })).not.toBeChecked()
    await app.getByRole('button', { name:'Cerrar', exact:true }).click()
    await app.getByRole('button', { name:'Familia', exact:true }).click()
    await expect(app.getByRole('region', { name:'Tú', exact:true })).toContainText('0 de 3 sesiones')
    await expect(app.getByRole('heading', { name:'Medallas de la semana' })).toBeVisible()
    await app.getByRole('button', { name:'Animar a Luis', exact:true }).click()
    await app.getByRole('button', { name:'¡Buen trabajo!', exact:true }).click()
    await expect(app.getByRole('region', { name:'Luis' }).getByRole('status')).toContainText('¡Buen trabajo!')
    await app.getByRole('button', { name:'Progreso', exact:true }).click()
    await expect(app.getByText('0 de 3 sesiones completadas', { exact:true })).toBeVisible({ timeout:15000 })
    await expect(app.getByText('0 de 35 comidas registradas', { exact:true })).toBeVisible({ timeout:15000 })
    await expect(app.getByRole('button', { name:'Escuchar resumen', exact:true })).toBeVisible()
    await button('Registrar peso y medidas').click()
    await expect(app.getByLabel('Peso (kg)', { exact:true })).toBeVisible()
    await app.getByLabel('Peso (kg)', { exact:true }).fill('75')
    await app.getByLabel('Brazos (cm)', { exact:true }).fill('32')
    await app.getByLabel('Piernas (cm)', { exact:true }).fill('54')
    await button('Guardar registro').click()
    await expect(app.getByRole('img', { name:/Peso .*75 kg/ })).toBeVisible()
    await app.getByText('Línea de tiempo', { exact:true }).click()
    await expect(app.getByRole('list', { name:'Historial de progreso' })).toContainText('Peso 75 kg')
    await button('Preparar próxima semana').click()
    const preview = app.getByRole('dialog', { name:'Próxima semana' })
    await expect(preview.getByRole('button', { name:'Escuchar resumen' })).toBeVisible()
    await expect(preview).toContainText('no hay valoraciones')
    await expect(preview.locator('summary').filter({ hasText:/· \d+ min ·/ })).toHaveCount(3)
    await expect(button('Activar próxima semana')).toBeVisible()
    await button('Cerrar').click()
    await button('Hablar con Sofía').click()
    const dialog = app.getByRole('dialog')
    await dialog.getByLabel('Pregunta sobre tu plan').fill('¿Cómo voy esta semana?')
    await dialog.getByRole('button', { name:'Consultar', exact:true }).click()
    await expect(dialog.getByRole('status')).toContainText('0 de 3 sesiones completadas')
    await dialog.getByLabel('Pregunta sobre tu plan').fill('¿Cómo va mi peso?')
    await dialog.getByRole('button', { name:'Consultar', exact:true }).click()
    await expect(dialog.getByRole('status')).toContainText(/75\s*kg/)
    await dialog.getByLabel('Pregunta sobre tu plan').fill('¿Cómo van mis brazos y piernas?')
    await dialog.getByRole('button', { name:'Consultar', exact:true }).click()
    await expect(dialog.getByRole('status')).toContainText(/32\s*cm.*54\s*cm/)
    await expect(dialog.getByRole('status')).not.toContainText(/peso|75\s*kg/i)
    await expect(button('Escuchar respuesta')).toBeVisible()
    await dialog.getByRole('button', { name:'Cerrar', exact:true }).click()
    await app.getByRole('button', { name:'Alimentación', exact:true }).click()
    const list = app.getByRole('list', { name:'Comidas del día' })
    await expect(list.getByRole('listitem')).toHaveCount(5, {timeout:15000})
    await expect.poll(() => list.locator('img').evaluateAll(images =>
      images.filter(img => img.naturalWidth > 0).length), {timeout:15000}).toBeGreaterThan(0)
    await page.goto(origin + '/')
    await page.getByRole('button', { name:'Entrenamiento', exact:true }).waitFor()
    await page.getByRole('button', { name:'Recuperar sesión', exact:true }).click()
    const recovery = page.getByRole('dialog', { name:'Recuperar sesión' })
    await expect(recovery).toContainText(/domingo\D+20\b.*07:30/i)
    await recovery.getByRole('button', { name:'Confirmar cambio' }).click()
    await expect(page.getByRole('button', { name:/^domingo\D+20\b/i })).toHaveAttribute('aria-pressed','true')
    console.log(engine.name(), 'semana, comidas, fotos, recuperación y vista directa verificadas', url)
  } finally {
    await browser.close()
  }
}
