import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { App } from 'aws-cdk-lib'
import { PhotoLabStack } from './photo-lab-stack.js'

const configPath = process.env.HOMEGYM_PHOTO_LAB_CONFIG
if (!configPath) throw new Error('Indica el archivo local de configuración en HOMEGYM_PHOTO_LAB_CONFIG.')

let config: unknown
try {
  config = JSON.parse(readFileSync(configPath, 'utf8'))
} catch {
  throw new Error('No se pudo leer el JSON local del laboratorio de fotos.')
}

const app = new App({
  autoSynth: false,
  analyticsReporting: false,
  outdir: process.env.HOMEGYM_PHOTO_LAB_OUTDIR ?? join(import.meta.dirname, 'cdk.out-photo-lab'),
})
new PhotoLabStack(app, config, join(import.meta.dirname, '..', 'private'))
const assembly = app.synth()
console.log('Plantilla local del laboratorio de fotos generada en', assembly.directory)
