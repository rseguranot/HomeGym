import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { App } from 'aws-cdk-lib'
import { PilotWebStack } from './pilot-web.js'

const app = new App({
  autoSynth: false,
  analyticsReporting: false,
  outdir: process.env.HOMEGYM_PILOT_WEB_OUTDIR ?? join(import.meta.dirname, 'cdk.out-pilot-web'),
})
const manifestPath = process.env.HOMEGYM_PILOT_ANDROID_MANIFEST
const androidManifest = manifestPath === undefined ? undefined : JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown
new PilotWebStack(app, process.env.HOMEGYM_PILOT_AWS_ACCOUNT, process.env.HOMEGYM_PILOT_AWS_REGION, androidManifest)
const assembly = app.synth()
console.log('Plantilla del sitio del piloto generada en', assembly.directory)
