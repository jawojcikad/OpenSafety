/**
 * Prometheus metrics, in the text exposition format — no client library.
 *
 * Deliberately low-cardinality: label values are routes, methods and status
 * classes, never user or instance ids (those would blow up the time series).
 */
interface Histogram {
  buckets: number[]
  counts: number[]
  sum: number
  count: number
}

const histograms = new Map<string, Histogram>()
const counters = new Map<string, number>()
const gauges = new Map<string, () => number>()

const DEFAULT_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]

export function observeRequest(path: string, method: string, status: number, seconds: number): void {
  // Collapse ids out of the path so cardinality stays bounded.
  const route = path
    .replace(/\/(?:ins|iss|sec|itm|tpl|sit|org|usr|aud|job|upl|mem|cmt|role|sso|mfa|whk|dlv|sch)_[A-Za-z0-9_-]+/g, '/:id')
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/g, '/:uuid')
    .replace(/\/\d+/g, '/:id')
  const labels = `route="${route}",method="${method}",status="${Math.floor(status / 100)}xx"`

  const key = `http_request_duration_seconds{${labels}}`
  let histogram = histograms.get(key)
  if (!histogram) {
    histogram = { buckets: [...DEFAULT_BUCKETS], counts: new Array(DEFAULT_BUCKETS.length).fill(0), sum: 0, count: 0 }
    histograms.set(key, histogram)
  }
  histogram.count += 1
  histogram.sum += seconds
  for (let i = 0; i < DEFAULT_BUCKETS.length; i += 1) {
    if (seconds <= DEFAULT_BUCKETS[i]!) histogram.counts[i] += 1
  }

  increment(`opensafety_requests_total{${labels}}`)
}

export function increment(name: string, by = 1): void {
  counters.set(name, (counters.get(name) ?? 0) + by)
}

export function gauge(name: string, read: () => number): void {
  gauges.set(name, read)
}

export function metrics(): string {
  const lines: string[] = []

  lines.push('# HELP opensafety_uptime_seconds Process uptime.')
  lines.push('# TYPE opensafety_uptime_seconds gauge')
  lines.push(`opensafety_uptime_seconds ${process.uptime().toFixed(3)}`)

  lines.push('# HELP opensafety_memory_rss_bytes Resident set size.')
  lines.push('# TYPE opensafety_memory_rss_bytes gauge')
  lines.push(`opensafety_memory_rss_bytes ${process.memoryUsage.rss()}`)

  // Prometheus requires `# TYPE <metric_name> <type>` once per metric family,
  // using the bare metric name without any `{labels}`.
  const declaredTypes = new Set<string>()
  const declareType = (fullName: string, kind: 'counter' | 'gauge' | 'histogram') => {
    const base = fullName.split('{')[0]!
    if (declaredTypes.has(base)) return
    declaredTypes.add(base)
    lines.push(`# TYPE ${base} ${kind}`)
  }

  for (const [name, value] of counters) {
    declareType(name, 'counter')
    lines.push(`${name} ${value}`)
  }

  for (const [name, read] of gauges) {
    try {
      const value = read()
      declareType(name, 'gauge')
      lines.push(`${name} ${value}`)
    } catch {
      /* a broken gauge must not break the scrape */
    }
  }

  for (const [key, histogram] of histograms) {
    const name = key.split('{')[0]!
    const labels = key.includes('{') ? key.slice(key.indexOf('{') + 1, -1) : ''
    declareType(name, 'histogram')
    for (let i = 0; i < histogram.buckets.length; i += 1) {
      const bucket = histogram.buckets[i]!
      const labelSet = labels ? `${labels},le="${bucket}"` : `le="${bucket}"`
      lines.push(`${name}_bucket{${labelSet}} ${histogram.counts[i]}`)
    }
    const infLabels = labels ? `${labels},le="+Inf"` : 'le="+Inf"'
    lines.push(`${name}_bucket{${infLabels}} ${histogram.count}`)
    lines.push(`${name}_sum${labels ? `{${labels}}` : ''} ${histogram.sum.toFixed(6)}`)
    lines.push(`${name}_count${labels ? `{${labels}}` : ''} ${histogram.count}`)
  }

  return `${lines.join('\n')}\n`
}

export const resetMetrics = (): void => {
  counters.clear()
  histograms.clear()
  gauges.clear()
}
