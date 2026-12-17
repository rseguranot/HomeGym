import { join } from 'node:path'
import { App } from 'aws-cdk-lib'
import { AccountStack } from './stack.js'

const app = new App({
  autoSynth: false,
  analyticsReporting: false,
  outdir: process.env.CDK_OUTDIR ?? join(import.meta.dirname, 'cdk.out'),
})
new AccountStack(app, 'HomeGymAccounts', join(import.meta.dirname, '..', 'private', 'backend'))
const assembly = app.synth()
console.log('Plantilla local generada en', assembly.directory)
