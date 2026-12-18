import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { checkBackgroundPreference, inspectBackgroundPreference } from './save-cdp.mjs'

test('distingue el toque, el guardado y la lectura posterior de la preferencia', () => {
  const page = markup => new JSDOM(markup, { url: 'https://localhost/', runScripts: 'outside-only' }).window
  const dialog = '<dialog open aria-label="Mis recordatorios"><label><input type="checkbox" checked> Avisos con la app cerrada</label></dialog>'
  const before = page(dialog)
  const reopened = page('')
  const key = 'hg-demo-reminders:preferences:ana'
  const inspect = window => window.eval('(' + inspectBackgroundPreference.toString() + ')()')
  try {
    before.localStorage.setItem(key, '{"background":true}')
    checkBackgroundPreference(inspect(before), 'checkbox', true)
    assert.throws(() => checkBackgroundPreference(inspect(before), 'checkbox', false), /casilla HTML/)

    before.document.querySelector('input').click()
    checkBackgroundPreference(inspect(before), 'checkbox', false)
    assert.throws(() => checkBackgroundPreference(inspect(before), 'saved', false), /sigue abierto/)
    before.document.querySelector('dialog').remove()
    assert.throws(() => checkBackgroundPreference(inspect(before), 'saved', false), /difiere/)
    before.localStorage.setItem(key, '{}')
    checkBackgroundPreference(inspect(before), 'saved', false)

    assert.throws(() => checkBackgroundPreference(inspect(reopened), 'saved', false), /ilegible/)
    reopened.localStorage.setItem(key, before.localStorage.getItem(key))
    checkBackgroundPreference(inspect(reopened), 'saved', false)
    assert.deepEqual(Object.keys(inspect(reopened)).sort(), ['checked', 'dialogs', 'stored'])
  } finally {
    before.close()
    reopened.close()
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
