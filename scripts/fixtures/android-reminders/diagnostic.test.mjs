import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { activateSaveButton, checkBackgroundPreference, inspectBackgroundPreference } from './save-cdp.mjs'
import { quietHoursFixture } from './schedule-quiet-hours.mjs'
import { normalReminder } from './schedule-normal.mjs'

const page = markup => new JSDOM(markup, { url: 'https://localhost/', runScripts: 'outside-only' }).window
const inspect = (window, field) =>
  window.eval('(' + inspectBackgroundPreference.toString() + ')(' + JSON.stringify(field) + ')')

test('prepara una alarma inexacta genérica a partir del reloj actual', () => {
  const now = Date.parse('2026-12-20T23:59:15.865Z')
  const plan = normalReminder(now)
  assert.equal(plan.when, Date.parse('2026-12-21T00:00:45Z'))
  assert.deepEqual(plan.notification, {
    id: 41997, title: 'Nueva semana disponible', body: 'Abre HomeGym para revisar el plan semanal.',
    isExactNotification: false, foreground: false, schedule: { at: '2026-12-21T00:00:45.000Z' },
  })
})

test('el fallback activa con Enter únicamente el botón de guardado enfocado', async () => {
  const states = [{ state: 'out-of-view' }, { state: 'ready', x: 206, y: 615, focused: true }]
  const events = []
  const command = async (method, parameters) => {
    if (method === 'Runtime.evaluate') return { result: { type: 'object', value: states.shift() } }
    assert.equal(method, 'Input.dispatchKeyEvent')
    events.push([parameters.type, parameters.key, parameters.windowsVirtualKeyCode, parameters.text])
  }
  await activateSaveButton(command, () => {})
  assert.deepEqual(events, [['keyDown', 'Enter', 13, '\r'], ['keyUp', 'Enter', 13, undefined]])

  states.push({ state: 'ready', x: 206, y: 615 }, { state: 'ready', x: 206, y: 615, focused: false })
  await assert.rejects(activateSaveButton(command, () => {}), /no confirmó el foco/)
  assert.equal(events.length, 2)
})

test('programa simultáneamente el control y el aviso que será tardío durante el silencio', () => {
  for (const hour of [9, 22]) {
    const now = new Date(2026, 11, 20, hour, 45, 0).getTime()
    const fixture = quietHoursFixture(now)
    const { control, silent, notifications, when } = fixture
    assert.equal(when - now, 10 * 60_000)
    assert.deepEqual(notifications.map(notification => notification.id), [control, silent])
    const [positive, suppressed] = notifications
    assert.equal(positive.schedule.at, suppressed.schedule.at)
    assert.equal(positive.extra, undefined)
    assert.equal(suppressed.isExactNotification, false)
    const { homegymQuietStart: start, homegymQuietEnd: end } = suppressed.extra
    const minute = instant => new Date(instant).getHours() * 60 + new Date(instant).getMinutes()
    const withinQuiet = m => start < end ? m >= start && m < end : m >= start || m < end
    assert.equal(withinQuiet(minute(when)), false)
    assert.equal(withinQuiet(minute(when + 65 * 60_000)), true)
    if (hour === 22) assert(start > end, 'El ensayo nocturno debe cruzar medianoche.')
  }
})

test('distingue el toque, el guardado nativo y el estado tras reabrir', async () => {
  const dialog = '<dialog open aria-label="Mis recordatorios"><label><input type="checkbox" checked> Avisos con la app cerrada</label></dialog>'
  const before = page(dialog)
  const reopened = page('')
  const reads = []
  let nativeValue = '{"background":true}'
  let webStorageReads = 0
  try {
    for (const window of [before, reopened]) {
      window.Capacitor = { async nativePromise(plugin, method, options) {
        reads.push([plugin, method, { ...options }])
        return { value: nativeValue }
      } }
      Object.defineProperty(window, 'localStorage', { get() { webStorageReads++; throw new Error('Sin Web Storage') } })
    }
    const checked = await inspect(before, 'checkbox')
    checkBackgroundPreference(checked, 'checkbox', true)
    assert.throws(() => checkBackgroundPreference(checked, 'checkbox', false), /casilla HTML/)

    before.document.querySelector('input').click()
    checkBackgroundPreference(await inspect(before, 'checkbox'), 'checkbox', false)
    const open = await inspect(before, 'saved')
    assert.throws(() => checkBackgroundPreference(open, 'saved', false), /sigue abierto/)
    assert.equal(reads.length, 0)
    before.document.querySelector('dialog').remove()

    const previous = await inspect(before, 'saved')
    checkBackgroundPreference(previous, 'saved', true)
    assert.throws(() => checkBackgroundPreference(previous, 'saved', false), /difiere/)
    nativeValue = '{"workout":true,"mealTimes":{}}'
    checkBackgroundPreference(await inspect(before, 'saved'), 'saved', false)
    const afterRestart = await inspect(reopened, 'saved')
    checkBackgroundPreference(afterRestart, 'saved', false)
    assert.deepEqual({ ...afterRestart }, { dialogs: 0, checked: null, stored: false })
    assert.deepEqual(reads, Array.from({ length: 3 }, () =>
      ['AndroidReminderPreferences', 'get', { profileId: 'ana' }]))
    assert.equal(webStorageReads, 0)
  } finally {
    before.close()
    reopened.close()
  }
})

test('rechaza el puente ausente, una lectura fallida y respuestas nativas ilegibles', async () => {
  const window = page('')
  try {
    const invalidReads = [
      undefined,
      async () => { throw new Error('Detalle privado del puente') },
      async () => ({ value: null }),
      async () => ({ value: 'Contenido inválido' }),
      async () => ({ value: '{"background":"false"}' }),
      async () => ({ value: '[]' }),
    ]
    for (const nativePromise of invalidReads) {
      window.Capacitor = nativePromise ? { nativePromise } : undefined
      const result = await inspect(window, 'saved')
      assert.deepEqual({ ...result }, { dialogs: 0, checked: null, stored: null })
      assert.throws(() => checkBackgroundPreference(result, 'saved', false), /preferencia guardada legible/)
    }
  } finally {
    window.close()
  }
})

test('distingue una alarma ajena, un aviso y una muestra incompleta', () => {
  const scripts = fileURLToPath(new URL('../../', import.meta.url))
  const simulation = String.raw`
    $ErrorActionPreference = 'Stop'
    $tree = [System.Management.Automation.Language.Parser]::ParseFile(
        (Join-Path $PWD 'probar-avisos-android.ps1'), [ref]$null, [ref]$null)
    foreach ($name in 'Get-ActiveReminderAlarms','Classify-ReminderAlarms') {
        $function = $tree.Find({ param($node)
            $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name
        }, $true)
        . ([scriptblock]::Create($function.Extent.Text))
    }
    $pkg = 'com.rseguranot.homegym'
    $alarms = @'
  2 pending alarms:
    RTC_WAKEUP #0: Alarm{fe01 type 0 origWhen 1797778800000 whenElapsed 3000 com.rseguranot.homegym}
      operation=PendingIntent{fed0: PendingIntentRecord{ca01 com.rseguranot.homegym broadcastIntent}}
    RTC_WAKEUP #1: Alarm{fe02 type 0 origWhen 1797778800010 whenElapsed 3010 com.rseguranot.homegym}
      operation=PendingIntent{fed1: PendingIntentRecord{ca02 com.rseguranot.homegym broadcastIntent}}
  Pending user blocked background alarms:
    none
  Pending alarms per uid: [u0a142:2]
'@
    $intents = @'
  #0: PendingIntentRecord{ca01 com.rseguranot.homegym broadcastIntent}
    uid=10142 packageName=com.rseguranot.homegym type=broadcastIntent
    requestCode=41072 requestResolvedType=null
    requestIntent=Intent { cmp=com.rseguranot.homegym/com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher }
  #1: PendingIntentRecord{ca02 com.rseguranot.homegym broadcastIntent}
    uid=10142 packageName=com.rseguranot.homegym type=broadcastIntent
    requestIntent=Intent { cmp=com.rseguranot.homegym/.OtherReceiver }
'@
    $state = Get-ActiveReminderAlarms $alarms $pkg 10142
    $both = Classify-ReminderAlarms $state $intents $pkg 10142
    if (!$both.Complete -or $both.Other -ne 1 -or $both.Reminders -cne '41072:1797778800000') {
        throw 'La muestra mixta no se clasificó.'
    }
    $onlyOther = $alarms -replace '(?ms)^    RTC_WAKEUP #0:.*?(?=^    RTC_WAKEUP #1:)', '' -replace '142:2', '142:1' -replace '2 pending alarms', '1 pending alarms'
    $foreign = Classify-ReminderAlarms (Get-ActiveReminderAlarms $onlyOther $pkg 10142) $intents $pkg 10142
    if (!$foreign.Complete -or $foreign.Other -ne 1 -or $foreign.Reminders.Count -ne 0) {
        throw 'Una alarma ajena identificada se confundió con un aviso.'
    }
    $missingIntent = Classify-ReminderAlarms $state ($intents -replace 'ca02', 'bb02') $pkg 10142
    $missingUid = Classify-ReminderAlarms $state ($intents -replace 'uid=10142', 'uid=10143') $pkg 10142
    $missingCandidate = Classify-ReminderAlarms (Get-ActiveReminderAlarms ($onlyOther -replace '142:1', '142:2') $pkg 10142) $intents $pkg 10142
    $missingBlock = Classify-ReminderAlarms (Get-ActiveReminderAlarms ($onlyOther -replace '1 pending alarms', '2 pending alarms') $pkg 10142) $intents $pkg 10142
    if ($missingIntent.Complete -or $missingUid.Complete -or $missingCandidate.Complete -or $missingBlock.Complete) {
        throw 'Una muestra incompleta se aceptó como completa.'
    }
  `
  execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(simulation, 'utf16le').toString('base64')], { cwd: scripts, stdio: 'pipe' })
})

test('solo prueba la entrega con el aviso activo, propio y de contenido genérico', () => {
  const scripts = fileURLToPath(new URL('../../', import.meta.url))
  const simulation = String.raw`
    $ErrorActionPreference = 'Stop'
    $tree = [System.Management.Automation.Language.Parser]::ParseFile(
        (Join-Path $PWD 'probar-avisos-android.ps1'), [ref]$null, [ref]$null)
    $reader = $tree.Find({ param($node)
        $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Read-PostedReminder'
    }, $true)
    . ([scriptblock]::Create($reader.Extent.Text))
    $pkg = 'com.rseguranot.homegym'
    $record = @'
    NotificationRecord(0x00000101: pkg=com.rseguranot.homegym user=UserHandle{0} id=41072 tag=null importance=3 key=ignored: Notification(channel=default))
      uid=10142 userId=0
      opPkg=com.rseguranot.homegym
      notification=
            vis=0
            extras={
                android.title=String (Nueva semana disponible)
                android.text=String (Abre HomeGym para revisar el plan semanal.)
            }
      publicNotification=
            None
'@
    $header = 'Current Notification Manager state (filtered to com.rseguranot.homegym):'
    $archive = '  mArchive=Archive (1 notification)'
    $report = "$header" + [Environment]::NewLine + '  Notification List:' + [Environment]::NewLine + $record + [Environment]::NewLine + $archive
    if (!(Read-PostedReminder $report $pkg 10142 41072)) { throw 'No reconoció un aviso genérico activo.' }
    if (Read-PostedReminder ($report -replace 'Notification List:', 'Enqueued Notification List:') $pkg 10142 41072) {
        throw 'Una notificación encolada se confundió con una activa.'
    }
    function Assert-Unknown([string]$InputReport) {
        try { $null = Read-PostedReminder $InputReport $pkg 10142 41072 }
        catch { return }
        throw 'Se aceptó una muestra inválida.'
    }
    Assert-Unknown $header
    Assert-Unknown ($report -replace 'uid=10142', 'uid=10143')
    Assert-Unknown ($report -replace 'vis=0', 'vis=1')
    Assert-Unknown ($report -replace 'Nueva semana disponible', 'Texto no permitido')
    Assert-Unknown ($report -replace 'Abre HomeGym para revisar el plan semanal\.', 'Contenido no permitido')
    if (Read-PostedReminder $report $pkg 10142 41073) { throw 'Se aceptó otro identificador.' }
    if (Read-PostedReminder ($report -replace 'UserHandle\{0\}', 'UserHandle{10}') $pkg 10142 41072) { throw 'Se aceptó otro usuario.' }
    if (Read-PostedReminder ($report -replace 'pkg=com\.rseguranot\.homegym', 'pkg=com.rseguranot.homegym.extra') $pkg 10142 41072) {
        throw 'Se aceptó otro paquete.'
    }
    $onlyArchive = "$header" + [Environment]::NewLine + "$archive" + [Environment]::NewLine + $record
    if (Read-PostedReminder $onlyArchive $pkg 10142 41072) { throw 'El historial se confundió con una entrega activa.' }
  `
  execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(simulation, 'utf16le').toString('base64')], { cwd: scripts, stdio: 'pipe' })
})

test('identifica el aviso dominical entre otras alarmas y verifica solo su retiro al entregar', () => {
  const scripts = fileURLToPath(new URL('../../', import.meta.url))
  const simulation = String.raw`
    $ErrorActionPreference = 'Stop'
    Set-StrictMode -Version Latest
    $tree = [System.Management.Automation.Language.Parser]::ParseFile(
        (Join-Path $PWD 'probar-avisos-android.ps1'), [ref]$null, [ref]$null)
    foreach ($name in 'Select-SundayReminder','Wait-ReminderAlarmState') {
        $definition = $tree.Find({ param($node)
            $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name
        }, $true)
        . ([scriptblock]::Create($definition.Extent.Text))
    }
    $expected = '41072:1798381200000'
    $other = '41073:1798189200000'
    function Invoke-EmulatorAdb($Arguments, $Timeout) {
        if (($Arguments[0..2] -join ' ') -cne 'shell date -d' -or $Arguments[4] -cne '+%u-%H%M') {
            throw 'El ensayo debe consultar la hora civil sin cambiar el reloj.'
        }
        switch -CaseSensitive ($Arguments[3]) {
            '@1798381200' { '7-1700' }
            '@1798189200' { '5-1740' }
            default { 'sin fecha' }
        }
    }
    if ((Select-SundayReminder @($other, $expected)) -cne $expected) { throw 'Se eligió otro aviso.' }
    function Assert-Refused([scriptblock]$Command) {
        try { & $Command } catch { return }
        throw 'La muestra inválida debía rechazarse.'
    }
    Assert-Refused { Select-SundayReminder @($other) }
    Assert-Refused { Select-SundayReminder @($expected, '41075:1798381200000') }
    Assert-Refused { Select-SundayReminder @('41074:1798381201000') }
    $script:Reads = 0
    function Get-ReminderAlarmState {
        $script:Reads++
        $values = if ($script:Reads -eq 2) { @($expected, $other) } else { @($other) }
        [pscustomobject]@{ Complete = $script:Reads -ne 1; Reminders = @($values); Other = 0; UidCount = @($values).Count; Candidates = @($values).Count }
    }
    $observed = Wait-ReminderAlarmState $false -Original @($expected) -OnlyOriginal
    if ($script:Reads -ne 3 -or @($observed.Reminders).Count -ne 1 -or $observed.Reminders[0] -cne $other) {
        throw 'Se debe esperar una muestra completa sin el aviso elegido.'
    }
    Assert-Refused { Wait-ReminderAlarmState $false -OnlyOriginal }
    Assert-Refused { Wait-ReminderAlarmState $true -Original @($expected) -OnlyOriginal }
  `
  execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(simulation, 'utf16le').toString('base64')], { cwd: scripts, stdio: 'pipe' })
})
