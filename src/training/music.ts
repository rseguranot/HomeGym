type Phase = 'work' | 'rest' | 'cooldown'
type Rate = 1 | 0.75 | 0.5

// Ocho compases en re menor. A 120 BPM hay seis pulsos por repetición de tres segundos.
// Las capas comparten reloj y duración, incluso cuando una de ellas queda en silencio.
const mix = {
  work: [1, 1, 0.55],
  rest: [0, 0.58, 0.9],
  cooldown: [0, 0, 1],
} as const
const bars = [
  [38, 57, 62, 65], [34, 53, 57, 62], [41, 57, 60, 67], [36, 55, 62, 64],
  [38, 53, 57, 64], [34, 53, 58, 62], [36, 55, 60, 64], [33, 52, 60, 67],
]
const sampleRate = 24_000
const circle = 2 * Math.PI

function sound(seconds: number, wave: (t: number) => number, attack = 0.002) {
  const data = new Float32Array(Math.round(seconds * sampleRate))
  for (let i = 0; i < data.length; i++) {
    const t = i / sampleRate
    data[i] = wave(t) * Math.min(1, t / attack, (seconds - t) / 0.01)
  }
  return data
}

function pitched(synth: (hz: number) => Float32Array) {
  const notes = new Map<number, Float32Array>()
  return (midi: number) => {
    let note = notes.get(midi)
    if (!note) {
      note = synth(440 * 2 ** ((midi - 69) / 12))
      notes.set(midi, note)
    }
    return note
  }
}

// Sintetizar las notas una vez y colocarlas en la rejilla del tempo elegido.
// Cambiar la separación de los ataques mantiene la afinación y el golpe del bombo.
function render(context: AudioContext, rate: Rate) {
  const step = sampleRate / (8 * rate)
  const loop = context.createBuffer(3, bars.length * 16 * step, sampleRate)
  const drive = loop.getChannelData(0)
  const pulse = loop.getChannelData(1)
  const harmony = loop.getChannelData(2)
  function add(track: Float32Array, beat: number, note: Float32Array, level: number) {
    const start = Math.round(beat * step)
    for (let i = 0; i < note.length; i++) track[(start + i) % track.length] += note[i] * level
  }

  // Ruido reproducible para el charles y las palmas. El bombo barre de 161 a 51 Hz.
  let seed = 317
  function noise() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
  let previous = 0
  const hat = sound(0.12, t => {
    const next = noise()
    const high = next - previous
    previous = next
    return high * Math.exp(-37 * t)
  }, 0.0005)
  const clap = sound(0.21, t => {
    const burst = t < 0.036 ? t % 0.012 : t - 0.036
    return noise() * Math.exp(-28 * burst) + 0.5 * Math.sin(circle * 182 * t) * Math.exp(-24 * t)
  })
  const kick = sound(0.38, t =>
    Math.sin(circle * (51 * t + 2.75 * (1 - Math.exp(-40 * t)))) * Math.exp(-10 * t), 0.001)
  const bass = pitched(hz => sound(0.23, t => {
    const x = circle * hz * t
    return (Math.sin(x) + 0.62 * Math.sin(2 * x) + 0.32 * Math.sin(3 * x)) * Math.exp(-9 * t)
  }))
  const pluck = pitched(hz => sound(0.42, t => {
    const x = circle * hz * t
    return Math.sin(x + 1.7 * Math.exp(-25 * t) * Math.sin(2 * x)) * Math.exp(-12 * t)
  }, 0.005))
  const pad = pitched(hz => sound(2 / rate, t => {
    const x = circle * hz * t
    return (Math.sin(x) + 0.45 * Math.sin(x * 1.005)) * Math.min(1, (2 / rate - t) / 0.55)
  }, 0.18))

  bars.forEach(([root, low, mid, high], bar) => {
    const start = bar * 16
    for (const note of [root + 12, low, mid, high]) add(harmony, start, pad(note), 0.039)
    add(harmony, start + 2, pluck(mid + 12), 0.051)
    add(harmony, start + 10, pluck(high), 0.045)
    for (let i = 0; i < 16; i += 4) {
      const backbeat = i === 4 || i === 12
      add(backbeat ? drive : pulse, start + i, kick, 0.45)
      if (backbeat) add(drive, start + i + 0.06, clap, 0.145)
      add(drive, start + i + 2, hat, 0.078)
      add(drive, start + i + 3, hat, 0.03)
      add(pulse, start + i + 2, bass(root), 0.18)
    }
    // Pregunta y respuesta sincopadas, con eco de corchea con puntillo.
    const hook = bar % 2 ? [[1, mid], [6, high], [11, low], [14, mid]]
      : [[0, high], [3, mid], [7, low], [10, mid], [12, high]]
    for (const [offset, pitch] of hook) {
      const note = pluck(pitch + 12)
      add(drive, start + offset, note, 0.105)
      add(drive, start + offset + 3, note, 0.032)
    }
    if (bar % 4 === 3) {
      add(drive, start + 13, clap, 0.065)
      add(drive, start + 15, clap, 0.085)
    }
  })
  return loop
}

/** El integrador activa el contexto tras el gesto. El bucle corre en Web Audio sin temporizadores. */
export function createMusic(context: AudioContext) {
  const output = context.createGain()
  let volume = 0.5
  output.gain.value = volume
  const splitter = context.createChannelSplitter(3)
  const layers = mix.work.map((_, channel) => {
    const layer = context.createGain()
    layer.gain.value = 0
    splitter.connect(layer, channel)
    layer.connect(output)
    return layer.gain
  })
  const loops = new Map<Rate, AudioBuffer>()
  let active: { source: AudioBufferSourceNode; phase: Phase; rate: Rate; start: number; offset: number } | null = null
  let lastSource: AudioBufferSourceNode | null = null
  let availableAt = 0

  function levels(values: readonly number[], at: number, smoothing: number) {
    layers.forEach((gain, i) => {
      gain.cancelScheduledValues(at)
      gain.setTargetAtTime(values[i], at, smoothing)
    })
  }

  function stop() {
    if (!active) return
    const now = context.currentTime
    availableAt = Math.max(active.start, now + 0.015)
    levels([0, 0, 0], now, 0.003)
    active.source.stop(availableAt)
    active = null
  }

  function play(phase: Phase, rate: Rate) {
    if (active?.rate === rate) {
      if (active.phase !== phase) {
        active.phase = phase
        levels(mix[phase], Math.max(context.currentTime, active.start), 0.07)
      }
      return
    }
    const buffer = loops.get(rate) ?? render(context, rate)
    loops.set(rate, buffer)
    const prior = active
    stop()
    // El bucle nuevo empieza en la misma fracción del compás, justo al terminar el anterior.
    const start = Math.max(availableAt, context.currentTime)
    const offset = prior ? ((prior.offset + (start - prior.start)) * prior.rate / rate) % buffer.duration : 0
    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(splitter)
    source.onended = () => {
      source.disconnect()
      if (lastSource === source) {
        output.disconnect()
        lastSource = null
      }
    }
    if (!lastSource) output.connect(context.destination)
    lastSource = source
    levels(mix[phase], start, 0.005)
    source.start(start, offset)
    active = { source, phase, rate, start, offset }
  }

  return {
    get volume() { return volume },
    set volume(value: number) {
      volume = Number.isFinite(value) ? Math.max(0, Math.min(value, 1)) : 0
      output.gain.setTargetAtTime(volume, context.currentTime, 0.012)
    },
    play, stop,
  }
}
