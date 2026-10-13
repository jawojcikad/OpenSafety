/**
 * Generates the PWA icons without any image dependency: a scanline polygon
 * rasteriser feeding a hand-rolled PNG encoder (zlib is built into Node/Bun).
 *
 *   bun run scripts/gen-icons.mjs
 */
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

const OUT_DIR = fileURLToPath(new URL('../public/', import.meta.url))
mkdirSync(OUT_DIR, { recursive: true })

const CANVAS = [13, 21, 36] // #0d1524
const SHIELD = [56, 189, 248] // #38bdf8
const KNOCKOUT = [13, 21, 36]

/* --- geometry (normalised 0..1, y down) ----------------------------- */

const SHIELD_POLYGON = [
  [0.5, 0.13],
  [0.79, 0.25],
  [0.79, 0.5],
  [0.74, 0.63],
  [0.5, 0.85],
  [0.26, 0.63],
  [0.21, 0.5],
  [0.21, 0.25],
]

function thickLine(x1, y1, x2, y2, thickness) {
  const dx = x2 - x1
  const dy = y2 - y1
  const length = Math.hypot(dx, dy)
  const nx = (-dy / length) * (thickness / 2)
  const ny = (dx / length) * (thickness / 2)
  return [
    [x1 + nx, y1 + ny],
    [x2 + nx, y2 + ny],
    [x2 - nx, y2 - ny],
    [x1 - nx, y1 - ny],
  ]
}

const CHECK_POLYGONS = [thickLine(0.35, 0.51, 0.47, 0.63, 0.085), thickLine(0.47, 0.63, 0.66, 0.43, 0.085)]

function insidePolygon(x, y, polygon) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i]
    const [xj, yj] = polygon[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside
    }
  }
  return inside
}

/** 3×3 supersampling gives clean edges without a real AA pass. */
function renderRgba(size) {
  const pixels = Buffer.alloc(size * size * 4)
  const samples = 3

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0
      let g = 0
      let b = 0

      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const x = (px + (sx + 0.5) / samples) / size
          const y = (py + (sy + 0.5) / samples) / size

          let colour = CANVAS
          if (insidePolygon(x, y, SHIELD_POLYGON)) {
            colour = SHIELD
            for (const polygon of CHECK_POLYGONS) {
              if (insidePolygon(x, y, polygon)) {
                colour = KNOCKOUT
                break
              }
            }
          }
          r += colour[0]
          g += colour[1]
          b += colour[2]
        }
      }

      const total = samples * samples
      const offset = (py * size + px) * 4
      pixels[offset] = Math.round(r / total)
      pixels[offset + 1] = Math.round(g / total)
      pixels[offset + 2] = Math.round(b / total)
      pixels[offset + 3] = 255
    }
  }

  return pixels
}

/* --- minimal PNG encoder -------------------------------------------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buffer) {
  let crc = -1
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ -1) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typed))
  return Buffer.concat([length, typed, crc])
}

function encodePng(rgba, size) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // colour type RGBA
  header[10] = 0
  header[11] = 0
  header[12] = 0

  // Each scanline is prefixed with a filter byte (0 = none).
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1)
    raw[rowStart] = 0
    rgba.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4)
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/* --- emit ----------------------------------------------------------- */

const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" rx="14" fill="#0d1524"/>
  <path d="M32 8.3 50.5 16v16c0 12-7.4 20.8-18.5 24.4C20.9 52.8 13.5 44 13.5 32V16Z" fill="#38bdf8"/>
  <path d="M23.5 32.5 29.5 38.5 41 26" fill="none" stroke="#0d1524" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`

writeFileSync(`${OUT_DIR}favicon.svg`, faviconSvg)

for (const size of [192, 512]) {
  const png = encodePng(renderRgba(size), size)
  writeFileSync(`${OUT_DIR}icon-${size}.png`, png)
  console.log(`  icon-${size}.png  ${(png.length / 1024).toFixed(1)} KB`)
}
console.log('  favicon.svg')
