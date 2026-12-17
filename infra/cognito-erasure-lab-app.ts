import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { App } from 'aws-cdk-lib'
import { CognitoErasureLabStack } from './cognito-erasure-lab.js'

const configPath = process.env.HOMEGYM_COGNITO_LAB_CONFIG
if (!configPath) throw new Error('Indica el archivo local en HOMEGYM_COGNITO_LAB_CONFIG.')

let config: unknown
try {
  config = JSON.parse(readFileSync(configPath, 'utf8'))
} catch {
  throw new Error('No se pudo leer el JSON local del laboratorio de Cognito.')
}

const privateDir = join(import.meta.dirname, '..', 'private')
const app = new App({
  autoSynth: false,
  analyticsReporting: false,
  outdir: process.env.HOMEGYM_COGNITO_LAB_OUTDIR ?? mkdtempSync(join(tmpdir(), 'homegym-cognito-erasure-cdk-')),
})
new CognitoErasureLabStack(app, config, privateDir)
const assembly = app.synth()
console.log('Plantilla local del laboratorio de Cognito generada en', assembly.directory)
