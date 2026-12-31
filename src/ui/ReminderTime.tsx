import { useState } from 'react'
import type { QuietHours } from '../reminders/local'
import { displayTime } from '../domain/display-time'
import './reminder-time.css'

const digits = (n: number) => String(n).padStart(2, '0')
const minutes = Array.from({ length: 60 }, (_, i) => digits(i))
const hours = Array.from({ length: 12 }, (_, i) => i + 1)

// El formato del selector nativo depende de la configuración regional del dispositivo.
export function TimeField({ label, value, change, name, errorId }: {
  label: string; value?: string; change: (time: string) => void; name?: string; errorId?: string
}) {
  const [partial, setPartial] = useState({ minute: '00', pm: false })
  const [hour, minute = partial.minute] = value?.split(':') ?? []
  const pm = hour ? Number(hour) >= 12 : partial.pm
  const twelve = hour ? Number(hour) % 12 || 12 : 0
  function update(h: number, m: string, afternoon: boolean) {
    if (!h) return setPartial({ minute: m, pm: afternoon })
    change(digits(h % 12 + (afternoon ? 12 : 0)) + ':' + m)
  }
  return <div className="hg-clock" role="group" aria-label={label}>
    <small>{label}</small>
    <div>
      <select name={name} aria-invalid={errorId ? true : undefined} aria-describedby={errorId}
        aria-label={label + ' · hora'} value={twelve} onChange={e => update(Number(e.target.value), minute, pm)}>
        {!twelve && <option disabled value={0}>–</option>}
        {hours.map(h => <option key={h}>{h}</option>)}
      </select>
      <span aria-hidden="true">:</span>
      <select aria-label={label + ' · minutos'} value={minute} onChange={e => update(twelve, e.target.value, pm)}>
        {minutes.map(m => <option key={m}>{m}</option>)}
      </select>
      <select aria-label={label + ' · AM o PM'} value={pm ? 'PM' : 'AM'}
        onChange={e => update(twelve, minute, e.target.value === 'PM')}>
        <option>AM</option><option>PM</option>
      </select>
    </div>
  </div>
}

export function QuietHoursRow({ value, change }: {
  value?: QuietHours; change: (value?: QuietHours) => void
}) {
  const [last, remember] = useState(value ?? { start: '22:00', end: '07:00' })
  const invalid = value && value.start === value.end
  return <details className="hg-quiet">
    <summary>
      Horas de silencio
      <small>{invalid ? 'Revisa el horario' : value ? displayTime(value.start) + ' – ' + displayTime(value.end) : 'Desactivadas'}</small>
    </summary>
    <label className="row">
      Silencio activado
      <input type="checkbox" role="switch" checked={!!value} onChange={e => {
        if (value) remember(value)
        change(e.target.checked ? last : undefined)
      }} />
    </label>
    {value && <>
      <div className="hg-quiet-range">
        <TimeField label="Desde" value={value.start} change={start => change({ ...value, start })} />
        <TimeField label="Hasta" value={value.end} change={end => change({ ...value, end })} />
      </div>
      {value.start > value.end && <small>El silencio continúa al día siguiente.</small>}
    </>}
    {invalid && <p role="alert">Elige horas distintas para el inicio y el fin del silencio.</p>}
  </details>
}
