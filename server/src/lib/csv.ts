/** Minimal RFC 4180 CSV writer with spreadsheet formula-injection neutralization. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  let text = Array.isArray(value) ? value.join(' | ') : String(value)
  // Neutralize spreadsheet formula triggers (`=`, `+`, `@`, tab/CR, or non-numeric `-`).
  if (/^[=+@\t\r]/.test(text) || /^-(?!\d)/.test(text)) {
    text = `'${text}`
  }
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv<T extends Record<string, unknown>>(
  rows: T[],
  columns: { key: keyof T & string; label: string }[],
): string {
  const header = columns.map((column) => csvCell(column.label)).join(',')
  const body = rows.map((row) => columns.map((column) => csvCell(row[column.key])).join(','))
  // BOM keeps Excel happy with UTF-8 content.
  return ['﻿' + header, ...body].join('\r\n')
}
