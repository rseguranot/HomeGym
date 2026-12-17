import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { App } from 'aws-cdk-lib'
import { AccountStack } from './stack.js'

const configPath = process.env.HOMEGYM_ANDROID_RELEASE_CONFIG
let context: Record<string, unknown> | undefined
if (configPath) {
  try {
    context = { androidDownload: JSON.parse(readFileSync(configPath, 'utf8')) }
  } catch {
    throw new Error('No se pudo leer la configuración local de la descarga de Android.')
  }
}
const app = new App({
  context,
  autoSynth: false,
  analyticsReporting: false,
  outdir: process.env.CDK_OUTDIR ?? join(import.meta.dirname, 'cdk.out'),
})
new AccountStack(app, 'HomeGymAccounts', join(import.meta.dirname, '..', 'private', 'backend'))
const assembly = app.synth()
console.log('Plantilla local generada en', assembly.directory)
