import { useState } from 'react'
import { start } from '../progress/core'
import { displayWeight, type JournalRecord } from '../progress/journal'
import type { BodyPart, WeightUnit } from '../progress'

type Metric = BodyPart | 'weight'
const ranges = { week: 'Esta semana', month: 'Este mes', year: 'Este año' }
const number = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 2 })
const short = new Intl.DateTimeFormat('es-DO', { timeZone: 'UTC', day: 'numeric', month: 'short' })

export function TrendChart({ records, unit, today, names }: {
  records: JournalRecord[]
  unit: WeightUnit
  today: string
  names: Record<Metric, string>
}) {
  const [metric, select] = useState<Metric>('weight')
  const [period, change] = useState<keyof typeof ranges>('month')
  const from = start(today, period)
  const suffix = metric === 'weight' ? unit : 'cm'
  const data = records.flatMap(record => {
    if (!record.adult || record.date < from || record.date > today) return []
    const value = metric === 'weight' ? displayWeight(record, unit) : record.measures?.[metric]
    return value === undefined ? [] : [{ time: Date.parse(record.date), value }]
  }).sort((a, b) => a.time - b.time)
  const first = data[0]
  const last = data.at(-1)
  const low = Math.min(...data.map(d => d.value))
  const high = Math.max(...data.map(d => d.value))
  const points = data.map(({ time, value }) => ({
    date: short.format(time), value: number.format(value),
    x: data.length === 1 ? 150 : 32 + 236 * (time - first.time) / (last!.time - first.time),
    y: high === low ? 88 : 144 - 110 * (value - low) / (high - low),
  }))
  const line = points.map(p => p.x + ',' + p.y).join(' ')
  const labels = new Set([0, points.length - 1])
  let previous = 32
  points.forEach(({ x }, i) => {
    if (x - previous >= 72 && x <= 196) {
      previous = x
      labels.add(i)
    }
  })
  const delta = last && Number((last.value - first.value).toFixed(2))
  return <>
    <h3>Línea de tendencia</h3>
    <label>Medida de la gráfica
      <select value={metric} onChange={e => select(e.target.value as Metric)}>
        {Object.entries(names).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </label>
    <label>Período de la gráfica
      <select value={period} onChange={e => change(e.target.value as keyof typeof ranges)}>
        {Object.entries(ranges).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </label>
    {!last ? <p>Sin registros de {names[metric].toLowerCase()} en este período.</p> : <>
      <h2>{number.format(last.value)} {suffix}</h2>
      <small>{short.format(last.time)} · {data.length === 1 ? 'Primer registro del período' :
        data.length + ' registros · Cambio ' + (delta! > 0 ? '+' : '') + number.format(delta || 0) + ' ' + suffix}</small>
      <svg role="img" width="100%" viewBox="0 0 300 194"
        aria-label={names[metric] + ' · ' + ranges[period] + ' · ' + points.map(p => p.date + ', ' + p.value + ' ' + suffix).join('. ')}>
        {[34,89,144].map(y => <path key={y} d={'M16 ' + y + 'h268'} stroke="var(--line)" />)}
        {data.length > 1 && <>
          <polygon points={'32,160 ' + line + ' 268,160'} fill="var(--accent)" opacity=".09" />
          <polyline points={line} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinejoin="round" />
        </>}
        {points.map(({ x, y, value, date }, i) => <g key={date} textAnchor="middle" fontSize="12">
          <circle cx={x} cy={y} r={labels.has(i) ? 4 : 2} fill="var(--accent)"><title>{date} · {value} {suffix}</title></circle>
          {labels.has(i) && <>
            <text x={x} y={y - 12} fill="var(--ink)" fontWeight="800">{value}</text>
            <text x={x} y="182" fill="var(--muted)">{date}</text>
          </>}
        </g>)}
      </svg>
    </>}
  </>
}
