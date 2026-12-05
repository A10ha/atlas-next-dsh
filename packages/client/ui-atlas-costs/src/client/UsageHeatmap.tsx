/** 模型用量热力图与单格读数。 @module */
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { tokenFields, totalTokens, type ModelTrend, type UsagePoint, type TrendInterval } from './usage-charts.ts'
import css from './UsagePage.module.css'

type Copy = PropsLocale<'atlas.costs'>['t']
type Cell = { model: string; point: string }
function axisLabel(point: UsagePoint, interval: TrendInterval): string {
  if (interval === 'hour') return point.label.slice(-5)
  if (interval === 'month') return point.id.slice(2)
  return interval === 'year' ? point.id : point.id.slice(5)
}
function Reading({ anchor, point, label, id, t }: { anchor: HTMLButtonElement; point: UsagePoint; label: string; id: string; t: Copy }) {
  const panel = useRef<HTMLDivElement>(null)
  const anchorRef = useRef(anchor)
  const position = useAnchoredPosition({ open: true, anchorRef, panelRef: panel, gap: 6, margin: 12 })
  return createPortal(<div ref={panel} id={id} className={css.chartTooltip} role="status" style={position ?? undefined}>
    <strong>{label}</strong><span>{point.label}</span>
    <dl>{(['tokens', ...tokenFields] as const).map(field => <div key={field}>
      <dt>{t(`monitor.${field}`)}</dt><dd>{point.input === null ? '—' : (field === 'tokens' ? totalTokens(point.known) : point.known[field]).toLocaleString()}</dd>
    </div>)}</dl>
    {point.partial && <span className={css.partial}>{t('monitor.partialPoint')}</span>}
  </div>, document.body)
}
/** 同周期内所有模型共享色阶；方向键在时间和模型之间移动。
 * @param props 共用时间轴、模型用量和界面文案。
 * @returns 可通过指针、键盘与触屏读取的热力图。
 */
export function UsageHeatmap({ points, series, interval, empty, t }: {
  points: UsagePoint[]
  series: ModelTrend[]
  interval: TrendInterval
  empty: boolean
  t: Copy
}) {
  const readingId = useId()
  const [cursor, setCursor] = useState<Cell | null>(null)
  const [reading, setReading] = useState<(Cell & { anchor: HTMLButtonElement }) | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useDismissOnOutsidePointer(root, reading !== null, () => { setReading(null) })
  const activeRow = series.find(row => row.id === reading?.model)
  const activePoint = activeRow?.points.find(point => point.id === reading?.point)
  const cursorRow = series.find(row => row.id === cursor?.model) ?? series[0]
  const cursorPoint = points.find(point => point.id === cursor?.point) ?? points[0]
  const peak = series.reduce((max, row) => row.points.reduce((value, point) => Math.max(value, totalTokens(point.known)), max), 0)
  const partial = series.some(row => row.points.some(point => point.partial))
  function navigate(event: KeyboardEvent<HTMLButtonElement>, row: number, column: number): void {
    if (event.key === 'Escape' && reading !== null) {
      event.preventDefault(); event.stopPropagation(); setReading(null)
      return
    }
    switch (event.key) {
      case 'ArrowLeft': column--; break
      case 'ArrowRight': column++; break
      case 'ArrowUp': row--; break
      case 'ArrowDown': row++; break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
    const table = event.currentTarget.closest('table')
    table?.tBodies[0]?.rows[Math.max(0, Math.min(row, series.length - 1))]?.cells[1 + Math.max(0, Math.min(column, points.length - 1))]
      ?.querySelector('button')?.focus()
  }
  return <section className={css.heatmap} aria-label={t('monitor.heatmap')}>
    <header className={css.chartHeading}><h3>{t('monitor.heatmap')}</h3><span>{t(`monitor.interval.${interval}`)}</span>
      {!empty && peak > 0 && <div className={css.scale}>{t('monitor.low')}{[0, 1, 2, 3, 4].map(level =>
        <i key={level} data-heat={level} aria-hidden="true" />)}{t('monitor.high')}</div>}
    </header>
    {empty || points.length === 0 || series.length === 0 ? <div className={css.chartEmpty}>{t(empty ? 'monitor.empty' : 'monitor.noHeatmap')}</div> :
      <div ref={root} className={css.heatScroll}>
        <table className={css.matrix} aria-label={t('monitor.heatmap')} style={{ '--buckets': points.length } as CSSProperties}>
          <thead><tr><th scope="col">{t('records.model')}</th>{points.map(point =>
            <th key={point.id} scope="col">{axisLabel(point, interval)}</th>)}</tr></thead>
          <tbody>{series.map((row, rowIndex) => <tr key={row.id}>
            <th scope="row"><strong>{row.model || t('unknown')}</strong><small>{row.provider || t('unknown')}</small></th>
            {row.points.map((point, column) => {
              const total = totalTokens(point.known)
              const level = total === 0 ? 0 : Math.ceil(total / peak * 4)
              const cell = { model: row.id, point: point.id }
              const show = (anchor: HTMLButtonElement): void => { setReading({ ...cell, anchor }) }
              const value = point.input === null ? t('unknown') : total.toLocaleString() + ' ' + t('monitor.tokenUnit')
              return <td key={point.id}><button type="button" className={css.heatCell}
                data-heat={level} data-partial={point.partial || undefined} data-active={activePoint === point || undefined}
                data-usage-model={row.id} data-usage-point={point.id}
                aria-label={`${row.label} · ${point.label} · ${value}${point.partial ? ' · ' + t('monitor.partialPoint') : ''}`}
                aria-describedby={activePoint === point ? readingId : undefined}
                tabIndex={row === cursorRow && point.id === cursorPoint?.id ? 0 : -1}
                onFocus={(event) => { setCursor(cell); show(event.currentTarget) }} onBlur={() => { setReading(null) }}
                onPointerEnter={(event) => { if (event.pointerType !== 'touch') show(event.currentTarget) }}
                onPointerLeave={(event) => { if (event.pointerType !== 'touch') setReading(null) }}
                onClick={(event) => { show(event.currentTarget) }} onKeyDown={(event) => { navigate(event, rowIndex, column) }} /></td>
            })}
          </tr>)}</tbody>
        </table>
      </div>}
    {partial && <div className={css.heatKey}><i data-heat="0" data-partial="true" />{t('monitor.partialPoint')}</div>}
    {reading !== null && activeRow !== undefined && activePoint !== undefined && <Reading
      key={JSON.stringify([reading.model, reading.point])} id={readingId}
      anchor={reading.anchor} label={activeRow.label} point={activePoint} t={t} />}
  </section>
}
