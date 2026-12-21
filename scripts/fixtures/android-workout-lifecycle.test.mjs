import assert from 'node:assert/strict'
import test from 'node:test'
import { backgroundWorkout } from './android-workout.mjs'

const packageId = 'com.rseguranot.homegym'
const launcher = 'com.android.launcher3'

function fixture({ homeWorks = true, sameProcess = true } = {}) {
  let foreground = packageId
  let pid = '6131'
  const actions = []
  const delays = []
  function device(args) {
    if (args[1] === 'pidof') return pid
    if (args[1] === 'cmd') return 'priority=0\n' + launcher + '/.Launcher'
    if (args[1] === 'dumpsys') return ' topResumedActivity=ActivityRecord{f u0 ' + foreground + '/.Main t17}'
    if (args[1] === 'input') {
      assert.deepEqual(args, ['shell', 'input', 'keyevent', 'KEYCODE_HOME'])
      actions.push('inicio')
      if (homeWorks) foreground = launcher
      return ''
    }
    assert.deepEqual(args, ['shell', 'am', 'start', '-W', '-n', packageId + '/.MainActivity'])
    actions.push('volver')
    foreground = packageId
    if (!sameProcess) pid = '9142'
    return ''
  }
  return { device, wait: async ms => { delays.push(ms) }, actions, delays }
}

test('sale al lanzador y vuelve a la actividad sin reiniciar el proceso', async () => {
  const f = fixture()
  await backgroundWorkout(f.device, f.wait)
  assert.deepEqual(f.actions, ['inicio', 'volver'])
  assert.deepEqual(f.delays, [6000])
})

test('exige que Inicio haya cambiado la actividad y que volver conserve el proceso', async () => {
  const noHome = fixture({ homeWorks: false })
  await assert.rejects(backgroundWorkout(noHome.device, noHome.wait), /no volvió al lanzador/)
  assert.deepEqual(noHome.actions, ['inicio'])

  const restart = fixture({ sameProcess: false })
  await assert.rejects(backgroundWorkout(restart.device, restart.wait), /reinició el proceso/)
})
