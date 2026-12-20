import { join } from 'node:path'
import { App } from 'aws-cdk-lib'
import { PilotWebStack } from './pilot-web.js'

const app = new App({
  autoSynth: false,
  analyticsReporting: false,
  outdir: process.env.HOMEGYM_PILOT_WEB_OUTDIR ?? join(import.meta.dirname, 'cdk.out-pilot-web'),
})
new PilotWebStack(app, process.env.HOMEGYM_PILOT_AWS_ACCOUNT, process.env.HOMEGYM_PILOT_AWS_REGION)
const assembly = app.synth()
console.log('Plantilla del sitio del piloto generada en', assembly.directory)
