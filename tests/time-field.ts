import { expect, type Locator } from '@playwright/test'

export async function selectTime(scope: Locator, label: string, hour: string, minutes: string, period: 'AM' | 'PM') {
  for (const [part, value] of [['hora', hour], ['minutos', minutes], ['AM o PM', period]] as const) {
    const control = scope.getByLabel(label + ' · ' + part, { exact: true })
    await control.selectOption(value)
    await expect(control).toHaveValue(value)
  }
}
