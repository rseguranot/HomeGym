#requires -Version 7.2
param([switch]$Infra, [switch]$Publicar)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$opt = @('--profile','personal','--region','us-east-1','--no-cli-pager')
$account = aws sts get-caller-identity @opt --query Account --output text
if ($LASTEXITCODE -or $account -notmatch '^\d{12}$') { throw 'Revisa el perfil personal' }
$stack = 'HomeGym-Simulador'
$dir = Join-Path $env:LOCALAPPDATA 'HomeGym'
$file = Join-Path $dir 'simulador.txt'
if ($Infra) {
  if (!(Test-Path -LiteralPath $file)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $password = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(16)).ToLowerInvariant()
    Set-Content -LiteralPath $file -Value @("Usuario: homegym","Clave: $password","Cuenta: $account")
  }
  $data = Get-Content -LiteralPath $file
  if ($data[2] -ne "Cuenta: $account" -or $data[1] -cnotmatch '^Clave: [a-f0-9]{32}$') { throw 'Comprueba el archivo local de acceso' }
  $basic = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes('homegym:' + $data[1].Substring(7)))
  $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::ASCII.GetBytes($basic))).ToLowerInvariant()
  aws cloudformation deploy @opt --stack-name $stack --template-file infra/simulador.yml --parameter-overrides "HeaderDigest=$digest" --no-fail-on-empty-changeset
  if ($LASTEXITCODE) { throw 'Error al configurar la infraestructura' }
}
$outputs = aws cloudformation describe-stacks @opt --stack-name $stack --query 'Stacks[0].Outputs' --output json | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'No se pudo leer la pila' }
$bucket = ($outputs | Where-Object OutputKey -eq BucketName).OutputValue
$domain = ($outputs | Where-Object OutputKey -eq HostName).OutputValue
if ($domain -notmatch '^[a-z0-9]+\.cloudfront\.net$' -or $bucket -notmatch '^homegym-simulador-web-[a-z0-9]+$') { throw 'Destino no reconocido' }
if ($Publicar) {
  if ($env:VITE_ACCOUNT_API -or (Get-ChildItem -Force -File .env* | Where-Object Name -ne '.env.example')) { throw 'Usa un entorno de demo sin configuración externa' }
  npm.cmd run typecheck
  if ($LASTEXITCODE) { throw 'Revisa los tipos de la aplicación' }
  npm.cmd run predev
  if ($LASTEXITCODE) { throw 'Error al preparar medios' }
  $out = "private/simulator-cdn"
  npx.cmd --no-install vite build --config vite.simulator.config.ts --mode simulator --outDir $out
  if ($LASTEXITCODE) { throw 'Error al compilar' }
  $root = (Resolve-Path $out).Path
  foreach ($item in Get-ChildItem $root -File -Force -Recurse) {
    $path = [IO.Path]::GetRelativePath($root,$item.FullName).Replace('\','/')
    if ($path -cnotmatch '^(index\.html|simulador/index\.html|hg\.svg|manifest\.webmanifest|assets/[\w.-]+\.(js|css|woff2?)|media/(plato-\d+|desayunos|(?:leo|sofia)-hg|(?:plancha|sentadilla|hombros)-(?:leo|sofia))\.webp|media/icon-(192|512)\.png)$') { throw "Revisar archivo $path" }
  }
  $target = "s3://$bucket/site"
  aws s3 sync @opt $out "$target/" --exclude '*.html' --cache-control 'private,no-cache' --no-follow-symlinks --only-show-errors
  if ($LASTEXITCODE) { throw 'Error al publicar los medios' }
  foreach ($page in 'index.html','simulador/index.html') {
    aws s3 cp @opt "$out/$page" "$target/$page" --content-type 'text/html; charset=utf-8' --cache-control 'no-store' --only-show-errors
    if ($LASTEXITCODE) { throw "Error al publicar $page" }
  }
}
"https://$domain/simulador/"
