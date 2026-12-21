import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'

const [mode, output, ...extra] = process.argv.slice(2)
const installable = mode === '--installable'
if (mode !== undefined && (!installable || !output || extra.length)) {
  throw new Error('Uso: node scripts/service-worker.mjs [--installable <salida del simulador>]')
}
const root = resolve(output ?? 'dist')
const scope = installable ? '/instalar/' : '/'
const entry = scope + 'index.html'
const worker = scope + 'sw.js'
const cachePrefix = installable ? 'homegym-instalar-' : 'homegym-'
let cachedEntry = entry

if (installable) {
  const manifest = JSON.parse(await readFile(join(root, 'manifest.webmanifest'), 'utf8'))
  const html = await readFile(join(root, 'index.html'), 'utf8')
  const link = 'href="/manifest.webmanifest"'
  if (!html.includes(link)) throw new Error('Falta el manifiesto en el HTML de la demo.')
  const installHtml = html.replace(link, 'href="/instalar/manifest.webmanifest"')
  const digest = createHash('sha256').update(installHtml).digest('hex')
  cachedEntry = scope + 'app-' + digest + '.html'
  await mkdir(join(root, 'instalar'), { recursive: true })
  await writeFile(join(root, entry), installHtml)
  await writeFile(join(root, cachedEntry), installHtml)
  await writeFile(join(root, scope, 'manifest.webmanifest'), JSON.stringify({
    ...manifest, id: scope, start_url: scope, scope,
  }))
}

const files = await readdir(root, { recursive: true, withFileTypes: true })
const paths = files.filter(file => file.isFile())
  .map(file => '/' + relative(root, join(file.parentPath, file.name)).replaceAll('\\', '/'))
  .filter(path => path !== worker && (!installable || path === cachedEntry || path === scope + 'manifest.webmanifest' ||
    path.startsWith('/assets/') || path.startsWith('/media/') || path === '/hg.svg'))
  .sort()
const hash = createHash('sha256')
const integrity = []
for (const path of paths) {
  const bytes = await readFile(join(root, path))
  hash.update(path).update(bytes)
  if (installable) integrity.push('sha256-' + createHash('sha256').update(bytes).digest('base64'))
}
const cache = cachePrefix + hash.digest('hex').slice(0, 18)
const precache = installable ? ` const existed=await caches.has(CACHE)
 const cache=await caches.open(CACHE)
 try {
  const integrity=${JSON.stringify(integrity)}
  await cache.addAll(FILES.map((path,index)=>new Request(path,{cache:'reload',integrity:integrity[index]})))
 } catch(error) {
  if(!existed) await caches.delete(CACHE)
  throw error
 }
` : ` const cache=await caches.open(CACHE)
 await cache.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))
`
await writeFile(
  join(root, worker),
  `const CACHE=${JSON.stringify(cache)}, FILES=${JSON.stringify(paths)}
self.addEventListener('install',event=>event.waitUntil((async()=>{
${precache}})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const k of await caches.keys()) if(${installable ? "k.startsWith('homegym-instalar-')" : "/^homegym-(?!instalar-)/.test(k)"}&&k!==CACHE) await caches.delete(k)
 await self.clients.claim()
})()))
self.addEventListener('message',e=>{if(e.data==='INSTALL') e.waitUntil(self.skipWaiting())})
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url)
 if(event.request.method!=='GET'||url.origin!==self.location.origin)return
 const path=url.pathname===${JSON.stringify(scope)}||url.pathname===${JSON.stringify(entry)}?${JSON.stringify(cachedEntry)}:url.pathname
 if(!FILES.includes(path)) return
 event.respondWith(caches.open(CACHE).then(c=>c.match(path)).then(hit=>hit||fetch(event.request)))
})
`,
)
