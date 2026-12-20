import { expect, test } from '@playwright/test'
import { workoutProbe } from '../../scripts/fixtures/android-workout.mjs'

test.use({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })

test('la sonda Android selecciona el lunes del calendario desde un domingo de descanso', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-20T12:00:00-04:00'))
  await page.goto('/simulador/')
  const app = page.frameLocator('iframe[title="HomeGym"]')
  await page.getByRole('button', { name: 'Abrir ejemplo con Ana' }).click()
  await app.getByRole('button', { name: 'Aceptar mi plan', exact: true }).click()
  await expect(app.getByRole('heading', { name: /Hola,\s*Ana/ })).toBeVisible()
  await page.setViewportSize({ width: 393, height: 800 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Entrenamiento', exact: true }).click()

  await expect(page.locator('.calendar button[aria-pressed="true"]')).toHaveAttribute('aria-label', /^domingo\b/i)
  await expect(page.getByRole('button', { name: /^lunes\b/i })).toHaveCount(2)
  const target = await page.evaluate(`(${workoutProbe.toString()})('page', 'button', 'lunes')`)
  expect(target).not.toBeNull()
  await page.mouse.click(target.x, target.y)
  await expect(page.locator('.calendar button.has[aria-pressed="true"]')).toHaveAttribute('aria-label', /^lunes\b/i)
  await expect(page.getByRole('button', { name: 'Empezar entrenamiento', exact: true })).toBeEnabled()
})
