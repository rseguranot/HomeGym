import { expect, type Page, type Route } from '@playwright/test'
import type { AccountCommand, AccountResult } from '../../src/contracts/accounts'

/** Retiene la primera respuesta de cada consulta, aunque el servidor ya haya terminado de leer. */
export async function delayReads(page: Page, origin: string,
  commands: Extract<AccountCommand['type'], 'view' | 'weekHistory' | 'progressTimeline'>[]) {
  const counts = new Map<string, number>()
  const previous = new Map<string, AccountResult>()
  let release!: () => void
  const delayed = new Promise<void>(resolve => { release = resolve })
  const deliveries: Promise<void>[] = []
  const endpoint = origin + '/account'
  async function intercept(route: Route) {
    const req = route.request()
    if (req.method() !== 'POST') return route.continue()
    const command = req.postDataJSON().type
    if (!commands.includes(command)) return route.continue()
    const count = (counts.get(command) ?? 0) + 1
    counts.set(command, count)
    if (count > 1) return route.continue()
    const response = await route.fetch()
    previous.set(command, await response.json())
    // Si la app ya canceló la descarga, Playwright puede haber cerrado la ruta.
    const delivery = delayed.then(async () => {
      if (!req.failure()) await route.fulfill({ response })
    })
    deliveries.push(delivery)
    await delivery
  }
  await page.route(endpoint, intercept)
  return {
    counts, previous,
    async start() {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect.poll(() => previous.size).toBe(commands.length)
    },
    async finish() {
      release()
      await Promise.all(deliveries)
      await page.unroute(endpoint, intercept)
    },
  }
}
