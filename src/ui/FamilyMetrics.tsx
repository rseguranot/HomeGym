import type { ReactNode } from 'react'
import type { AccountResult } from '../contracts/accounts'
import './family-metrics.css'

type Weight = NonNullable<NonNullable<AccountResult['board']>['members'][number]['weight']>
const number = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 2 })

function amount(item: Weight['current']) {
  return typeof item === 'string' ? item : number.format(item.value) + ' lb'
}

function change(item: Weight['thisWeek']) {
  if (typeof item === 'string') return item
  if (item.direction === 'Se mantuvo') return item.direction
  const delta = Math.abs(item.delta)
  return item.direction + ' ' + (delta < 0.01 ? 'menos de 0.01' : number.format(delta)) + ' lb'
}

export function MemberCard({ name, household, activity, medal, weight, children }: {
  name: string; household?: string; activity: string; medal?: string; weight?: Weight; children: ReactNode
}) {
  return <section className="panel hg-member" aria-label={name}>
    <div className="hg-member-heading">
      <span aria-hidden="true">{Array.from(name.trim())[0]?.toLocaleUpperCase('es-DO')}</span>
      <div><h3>{name}</h3>{household && <small>{household}</small>}</div>
    </div>
    <div className="hg-member-activity">
      <p>{activity}</p>
      {medal && <strong><span aria-hidden="true">◆ </span>{medal}</strong>}
    </div>
    {weight && <dl className="hg-member-weight">
      <div><dt>Peso inicial</dt><dd>{amount(weight.initial)}</dd></div>
      <div><dt>Peso actual</dt><dd>{amount(weight.current)}</dd></div>
      <div><dt>Esta semana</dt><dd>{change(weight.thisWeek)}</dd></div>
      <div><dt>Desde el inicio</dt><dd>{change(weight.sinceStart)}</dd></div>
    </dl>}
    {children}
  </section>
}
