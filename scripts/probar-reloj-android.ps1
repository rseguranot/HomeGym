#Requires -Version 7.2
# Comprobar el árbol de accesibilidad con datos ficticios, sin instalar ninguna APK.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$packageId = 'homegym.demo'
$weekdays = @('Lunes')
$parseErrors = $null
$source = Join-Path $PSScriptRoot 'probar-actualizacion-emulador.ps1'
$ast = [Management.Automation.Language.Parser]::ParseFile($source, [ref]$null, [ref]$parseErrors)
if ($parseErrors.Count) { throw $parseErrors[0] }
$functions = 'Get-UiLabel', 'Get-UiBounds', 'Get-ReachableQuestionnaireControl', 'Get-FixtureClockHour', 'Read-FixtureTrainingTransition'
foreach ($fn in $ast.FindAll({param($item) $item -is [Management.Automation.Language.FunctionDefinitionAst] -and $item.Name -in $functions}, $true)) {
    . ([scriptblock]::Create($fn.Extent.Text))
}

function Test-FixtureTime([string]$Controls, [string]$Expected, [bool]$Split) {
    [xml]$tree = @"
<hierarchy><node package="$packageId" bounds="[0,0][360,760]">
  <node package="$packageId" text="Pregunta 11 de 21" />
  $Controls
</node></hierarchy>
"@
    $state = Read-FixtureTrainingTransition $tree
    if (!$state.Time -or $state.SplitTime -ne $Split -or $state.Time.GetAttribute('resource-id') -cne $Expected) {
        throw "El ensayo no identificó el control esperado ($Expected)."
    }
}
$group = '<node package="homegym.demo" resource-id="grupo" content-desc="Hora de entrenamiento" enabled="true" bounds="[10,200][350,275]" />'
$hours = '<node package="homegym.demo" resource-id="hora" class="android.widget.Spinner" enabled="true" bounds="[12,215][110,265]" />'
$minutes = '<node package="homegym.demo" resource-id="minutos" class="android.widget.Spinner" enabled="true" bounds="[120,215][220,265]" />'
$period = '<node package="homegym.demo" resource-id="periodo" class="android.widget.Spinner" enabled="true" bounds="[222,215][348,265]" />'
Test-FixtureTime ($period + $minutes + $hours + $group) 'hora' $true
Test-FixtureTime ($hours.Replace('/>', 'content-desc="Hora de entrenamiento · hora" />') + $group) 'hora' $true
Test-FixtureTime ($group + $hours.Replace('/>', 'text="–" />')) 'hora' $true
Test-FixtureTime ($group.Replace('entrenamiento"', 'entrenamiento, 07:00"')) 'grupo' $false
Write-Output 'Comprobados selector de hora, minutos, período y reloj nativo en cuatro árboles de Android.'
