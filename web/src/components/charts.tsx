/**
 * Hand-rolled SVG charts. No charting dependency: these are small, print
 * cleanly, and cost nothing in bundle size on a phone.
 */
import { useId, useMemo } from 'react'
import { complianceBg } from '../lib/format'
import { cn } from './ui'
import { useI18n } from '../lib/i18n'

/* ------------------------------------------------------------------ *
 * Donut
 * ------------------------------------------------------------------ */

export interface DonutSlice {
  label: string
  value: number
  color: string
}

export function Donut({
  slices,
  size = 148,
  thickness = 16,
  centerLabel,
  centerValue,
  className,
}: {
  slices: DonutSlice[]
  size?: number
  thickness?: number
  centerLabel?: string
  centerValue?: string
  className?: string
}) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  const radius = (size - thickness) / 2
  const circumference = 2 * Math.PI * radius
  let offset = 0

  return (
    <div className={cn('flex items-center gap-5', className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--color-overlay)"
            strokeWidth={thickness}
          />
          {total > 0
            ? slices.map((slice) => {
                const fraction = slice.value / total
                const dash = fraction * circumference
                const element = (
                  <circle
                    key={slice.label}
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke={slice.color}
                    strokeWidth={thickness}
                    strokeDasharray={`${dash} ${circumference - dash}`}
                    strokeDashoffset={-offset}
                    strokeLinecap="butt"
                  />
                )
                offset += dash
                return element
              })
            : null}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          {centerValue ? (
            <>
              <span className="num text-2xl font-semibold text-ink">{centerValue}</span>
              {centerLabel ? <span className="text-[10px] tracking-wider text-muted uppercase">{centerLabel}</span> : null}
            </>
          ) : null}
        </div>
      </div>

      <ul className="min-w-0 space-y-1.5">
        {slices.map((slice) => (
          <li key={slice.label} className="flex items-center gap-2 text-xs">
            <span className="size-2.5 shrink-0 rounded-sm" style={{ background: slice.color }} />
            <span className="truncate text-muted">{slice.label}</span>
            <span className="num ml-auto font-medium text-ink">{slice.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Bars
 * ------------------------------------------------------------------ */

export interface BarDatum {
  label: string
  value: number
  secondary?: number | null
  color?: string
}

export function BarList({
  data,
  formatValue = (value: number) => String(value),
  className,
  emptyLabel,
}: {
  data: BarDatum[]
  formatValue?: (value: number) => string
  className?: string
  emptyLabel?: string
}) {
  const { t } = useI18n()
  const max = Math.max(1, ...data.map((datum) => Math.max(datum.value, datum.secondary ?? 0)))

  if (data.length === 0) {
    return <p className="py-6 text-center text-xs text-faint">{emptyLabel ?? t('charts.noData')}</p>
  }

  return (
    <ul className={cn('space-y-3', className)}>
      {data.map((datum) => (
        <li key={datum.label}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-xs">
            <span className="truncate text-muted">{datum.label}</span>
            <span className="num shrink-0 font-medium text-ink">{formatValue(datum.value)}</span>
          </div>
          <div className="flex h-2 items-center gap-1 overflow-hidden rounded-full bg-overlay">
            <div
              className={cn('h-full rounded-full transition-[width] duration-700', datum.color ?? 'bg-brand')}
              style={{ width: `${(datum.value / max) * 100}%` }}
            />
            {datum.secondary ? (
              <div
                className="h-full rounded-full bg-rose-500/70"
                style={{ width: `${((datum.secondary ?? 0) / max) * 100}%` }}
              />
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  )
}

/* ------------------------------------------------------------------ *
 * Trend (compliance + volume)
 * ------------------------------------------------------------------ */

export function TrendChart({
  points,
  height = 120,
  className,
}: {
  points: { day: string; total: number; avgCompliance: number | null }[]
  height?: number
  className?: string
}) {
  const { t } = useI18n()
  const gradientId = useId()
  const width = 640
  const padding = { top: 12, right: 8, bottom: 20, left: 8 }

  const geometry = useMemo(() => {
    if (points.length === 0) return null
    const innerWidth = width - padding.left - padding.right
    const innerHeight = height - padding.top - padding.bottom
    const maxVolume = Math.max(1, ...points.map((point) => point.total))

    const coordinates = points.map((point, index) => {
      const x = padding.left + (points.length === 1 ? innerWidth / 2 : (index / (points.length - 1)) * innerWidth)
      const compliance = point.avgCompliance ?? 0
      const y = padding.top + innerHeight - (compliance / 100) * innerHeight
      const barHeight = (point.total / maxVolume) * (innerHeight * 0.42)
      return { x, y, barHeight, point }
    })

    const line = coordinates.map((coordinate, index) => `${index === 0 ? 'M' : 'L'}${coordinate.x},${coordinate.y}`).join(' ')
    const area = `${line} L${coordinates.at(-1)!.x},${padding.top + innerHeight} L${coordinates[0]!.x},${padding.top + innerHeight} Z`

    return { coordinates, line, area, innerHeight, maxVolume, baseline: padding.top + innerHeight }
  }, [points, height])

  if (!geometry) {
    return <p className="py-10 text-center text-xs text-faint">{t('charts.notEnoughHistory')}</p>
  }

  return (
    <div className={cn('w-full', className)}>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ height }} preserveAspectRatio="none">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-brand)" stopOpacity="0.35" />
            <stop offset="100%" stopColor="var(--color-brand)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* volume bars behind the compliance line */}
        {geometry.coordinates.map((coordinate) => (
          <rect
            key={coordinate.point.day}
            x={coordinate.x - 5}
            y={geometry.baseline - coordinate.barHeight}
            width="10"
            height={coordinate.barHeight}
            rx="3"
            fill="var(--color-overlay)"
          />
        ))}

        <path d={geometry.area} fill={`url(#${gradientId})`} />
        <path d={geometry.line} fill="none" stroke="var(--color-brand)" strokeWidth="2" strokeLinejoin="round" />

        {geometry.coordinates.map((coordinate) => (
          <circle
            key={coordinate.point.day}
            cx={coordinate.x}
            cy={coordinate.y}
            r="2.6"
            fill="var(--color-canvas)"
            stroke="var(--color-brand)"
            strokeWidth="1.6"
          />
        ))}
      </svg>

      <div className="mt-1 flex justify-between text-[10px] text-faint">
        <span>{points[0]?.day.slice(5)}</span>
        <span>{points.at(-1)?.day.slice(5)}</span>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Score gauge (report header)
 * ------------------------------------------------------------------ */

export function ScoreRing({
  value,
  size = 132,
  label,
  sublabel,
}: {
  value: number | null
  size?: number
  label?: string
  sublabel?: string
}) {
  const { t } = useI18n()
  const thickness = 11
  const radius = (size - thickness) / 2
  const circumference = 2 * Math.PI * radius
  const clamped = Math.max(0, Math.min(100, value ?? 0))
  const color =
    clamped >= 90 ? 'var(--color-pass)' : clamped >= 75 ? '#38bdf8' : clamped >= 60 ? 'var(--color-warn)' : 'var(--color-fail)'

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--color-overlay)" strokeWidth={thickness} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={thickness}
          strokeDasharray={`${(clamped / 100) * circumference} ${circumference}`}
          strokeLinecap="round"
          className="transition-all duration-700"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="num text-2xl font-semibold" style={{ color }}>
          {value === null ? '—' : `${Math.round(value)}%`}
        </span>
        <span className="text-[10px] tracking-wider text-muted uppercase">{label ?? t('charts.compliance')}</span>
        {sublabel ? <span className="num text-[10px] text-faint">{sublabel}</span> : null}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Sparkline
 * ------------------------------------------------------------------ */

export function Sparkline({
  values,
  className,
  height = 32,
}: {
  values: number[]
  className?: string
  height?: number
}) {
  if (values.length < 2) return null
  const width = 100
  const max = Math.max(...values)
  const min = Math.min(...values)
  const range = max - min || 1
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width
      const y = height - ((value - min) / range) * (height - 4) - 2
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={cn('w-full', className)} style={{ height }} preserveAspectRatio="none">
      <polyline points={points} fill="none" stroke="var(--color-brand)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

export const severityColor = (severity: string): string =>
  ({ critical: '#f43f5e', high: '#fb923c', medium: '#fbbf24', low: '#38bdf8' })[severity] ?? '#38bdf8'

export const complianceBarClass = (value: number | null | undefined): string => complianceBg(value)
