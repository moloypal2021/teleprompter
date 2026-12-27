// Generates build/icon.ico: a white rounded square with black text lines.
// No dependencies. Run with: npm run icon
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUTPUT = join(ROOT, 'build', 'icon.ico')
const SIZES = [16, 24, 32, 48, 64, 128, 256]

const PAPER = [255, 255, 255]
const INK = [10, 10, 10]
const MARGIN = 0.03
const CORNER = 0.2
const BARS = [
  { left: 0.2, top: 0.3, width: 0.6, height: 0.07 },
  { left: 0.2, top: 0.42, width: 0.48, height: 0.07 },
  { left: 0.2, top: 0.54, width: 0.6, height: 0.07 },
  { left: 0.2, top: 0.66, width: 0.34, height: 0.07 }
]

const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value))

// Signed distance to a rounded box centred on (0, 0).
function roundedBoxDistance(x, y, halfWidth, halfHeight, radius) {
  const qx = Math.abs(x) - (halfWidth - radius)
  const qy = Math.abs(y) - (halfHeight - radius)
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0))
  return outside + Math.min(Math.max(qx, qy), 0) - radius
}

function coverage(distance, size) {
  return clamp(0.5 - distance * size)
}

function drawIcon(size) {
  const pixels = Buffer.alloc(size * size * 4)
  const half = 0.5 - MARGIN

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size - 0.5
      const v = (py + 0.5) / size - 0.5

      const paper = coverage(roundedBoxDistance(u, v, half, half, CORNER), size)

      let ink = 0
      for (const bar of BARS) {
        const cx = bar.left + bar.width / 2 - 0.5
        const cy = bar.top + bar.height / 2 - 0.5
        const radius = Math.min(bar.height, bar.width) * 0.35
        const distance = roundedBoxDistance(u - cx, v - cy, bar.width / 2, bar.height / 2, radius)
        ink = Math.max(ink, coverage(distance, size))
      }

      const offset = (py * size + px) * 4
      for (let channel = 0; channel < 3; channel++) {
        pixels[offset + channel] = Math.round(PAPER[channel] + (INK[channel] - PAPER[channel]) * ink)
      }
      pixels[offset + 3] = Math.round(paper * 255)
    }
  }
  return pixels
}

let crcTable = null
function crc32(buffer) {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let value = n
      for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
      crcTable[n] = value >>> 0
    }
  }
  let crc = 0xffffffff
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([length, body, crc])
}

function encodePng(size, pixels) {
  const stride = size * 4
  const raw = Buffer.alloc((stride + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0 // filter: none
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }

  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // colour type: RGBA
  header[10] = 0
  header[11] = 0
  header[12] = 0

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

function buildIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(images.length, 4)

  const directory = Buffer.alloc(16 * images.length)
  let offset = header.length + directory.length

  images.forEach(({ size, png }, index) => {
    const entry = index * 16
    directory[entry] = size >= 256 ? 0 : size
    directory[entry + 1] = size >= 256 ? 0 : size
    directory[entry + 2] = 0 // colour count
    directory[entry + 3] = 0 // reserved
    directory.writeUInt16LE(1, entry + 4) // colour planes
    directory.writeUInt16LE(32, entry + 6) // bits per pixel
    directory.writeUInt32LE(png.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })

  return Buffer.concat([header, directory, ...images.map((image) => image.png)])
}

const images = SIZES.map((size) => ({ size, png: encodePng(size, drawIcon(size)) }))
mkdirSync(dirname(OUTPUT), { recursive: true })
writeFileSync(OUTPUT, buildIco(images))
console.log(`Wrote ${OUTPUT} (${SIZES.join(', ')} px)`)
