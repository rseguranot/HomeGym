#requires -Version 7.2
param([switch]$Infra, [switch]$Publicar)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$opt = @('--profile','personal','--region','us-east-1','--no-cli-pager')
$account = aws sts get-caller-identity @opt --query Account --output text
if ($LASTEXITCODE -or $account -notmatch '^\d{12}$') { throw 'Revisa el perfil personal' }
$stack = 'HomeGym-Simulador'
if ($Infra) {
  aws cloudformation deploy @opt --stack-name $stack --template-file infra/simulador.yml --no-fail-on-empty-changeset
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
  node scripts/service-worker.mjs --installable $out
  if ($LASTEXITCODE) { throw 'Error al preparar la demo instalable' }
  $root = (Resolve-Path $out).Path
  foreach ($item in Get-ChildItem $root -File -Force -Recurse) {
    $path = [IO.Path]::GetRelativePath($root,$item.FullName).Replace('\','/')
    if ($path -cnotmatch '^(index\.html|simulador/index\.html|instalar/(index\.html|app-[a-f0-9]{64}\.html|manifest\.webmanifest|sw\.js)|hg\.svg|manifest\.webmanifest|assets/[\w.-]+\.(js|css|woff2?)|media/(plato-\d+|q-(zonas|objetos|frutas|viveres|otros)-\d{1,2}|desayunos|progreso-ejemplo|(?:leo|sofia)-hg|(?:plancha|sentadilla|hombros)-(?:leo|sofia)|sentadilla-secuencia-(?:leo|sofia)-[0-2])\.webp|media/icon-(192|512)\.png)$') { throw "Revisar archivo $path" }
  }
  $snapshot = @(Get-ChildItem -LiteralPath "$root/instalar" -File -Filter 'app-*.html')
  if ($snapshot.Count -ne 1) { throw 'Se esperaba un único HTML de la demo instalable identificado por su SHA-256' }
  $target = "s3://$bucket/site"
  aws s3 sync @opt $out "$target/" --exclude '*.html' --exclude 'instalar/sw.js' --exclude 'instalar/manifest.webmanifest' --cache-control 'private,no-cache' --no-follow-symlinks --only-show-errors
  if ($LASTEXITCODE) { throw 'Error al publicar los medios' }
  aws s3 cp @opt "$out/instalar/manifest.webmanifest" "$target/instalar/manifest.webmanifest" --content-type 'application/manifest+json' --cache-control 'no-cache' --only-show-errors
  if ($LASTEXITCODE) { throw 'Error al publicar el manifiesto de instalación' }
  aws s3 cp @opt $snapshot[0].FullName "$target/instalar/$($snapshot[0].Name)" --content-type 'text/html; charset=utf-8' --cache-control 'private,max-age=31536000,immutable' --only-show-errors
  if ($LASTEXITCODE) { throw 'Error al publicar la versión del HTML instalable' }
  foreach ($page in 'index.html','simulador/index.html','instalar/index.html') {
    aws s3 cp @opt "$out/$page" "$target/$page" --content-type 'text/html; charset=utf-8' --cache-control 'no-store' --only-show-errors
    if ($LASTEXITCODE) { throw "Error al publicar $page" }
  }
  aws s3 cp @opt "$out/instalar/sw.js" "$target/instalar/sw.js" --content-type 'text/javascript; charset=utf-8' --cache-control 'no-cache' --only-show-errors
  if ($LASTEXITCODE) { throw 'Error al publicar el service worker' }
}
"https://$domain/simulador/"
