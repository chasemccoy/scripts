// Reads what the archive needs to know from a font file (.otf, .ttf, .ttc, .otc): names, version, weight, width, axes
// and characters. No dependencies: the tables involved are small and stable.

import { createHash } from 'node:crypto'

const tag = (buf, at) => buf.toString('latin1', at, at + 4)

/** The fonts in a file: one for .otf and .ttf, several for a collection. Throws if it isn't a font we can read. */
export function readFonts(buf) {
  const magic = tag(buf, 0)
  if (magic === 'ttcf') {
    const count = buf.readUInt32BE(8)
    return Array.from({ length: count }, (_, i) => readFace(buf, buf.readUInt32BE(12 + i * 4)))
  }
  if (magic === 'OTTO' || magic === 'true' || buf.readUInt32BE(0) === 0x00010000) return [readFace(buf, 0)]
  throw new Error(`not an OpenType or TrueType font (starts with ${JSON.stringify(magic)})`)
}

function readFace(buf, start) {
  const tables = {}
  const count = buf.readUInt16BE(start + 4)
  for (let i = 0; i < count; i++) {
    const at = start + 12 + i * 16
    const offset = buf.readUInt32BE(at + 8)
    tables[tag(buf, at)] = buf.subarray(offset, offset + buf.readUInt32BE(at + 12))
  }
  for (const needed of ['name', 'head']) if (!tables[needed]) throw new Error(`no ${needed} table`)

  const names = readNames(tables.name)
  const os2 = tables['OS/2']
  const axes = tables.fvar ? readAxes(tables.fvar) : []
  const chars = tables.cmap ? readChars(tables.cmap) : new Set()
  const family = names[16] || names[1] || names[4] || names[6]
  const style = names[17] || names[2] || 'Regular'
  if (!family) throw new Error('no family name')
  const macStyle = tables.head.readUInt16BE(44)
  return {
    postscript: names[6] || `${family}-${style}`.replace(/[^\w-]/g, ''),
    family,
    style,
    version: readVersion(names[5], tables.head.readInt32BE(4) / 65536),
    versionName: names[5] || '',
    weight: os2 ? os2.readUInt16BE(4) : macStyle & 1 ? 700 : 400,
    width: os2 ? os2.readUInt16BE(6) : 5,
    italic: Boolean((os2 && os2.length > 63 && os2.readUInt16BE(62) & 0x201) || macStyle & 2) ||
      /italic|oblique|slanted/i.test(style),
    glyphs: tables.maxp ? tables.maxp.readUInt16BE(4) : 0,
    axes,
    chars,
  }
}

function readNames(table) {
  const count = table.readUInt16BE(2)
  const strings = table.readUInt16BE(4)
  const best = {}
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 12
    const [platform, encoding, language, id, length, offset] = [0, 2, 4, 6, 8, 10].map(o => table.readUInt16BE(at + o))
    if (id > 25) continue
    const raw = table.subarray(strings + offset, strings + offset + length)
    // English for Windows, then Unicode, then English for Mac, then whatever there is.
    const rank = platform === 3 && language === 0x409 ? 4 : platform === 0 ? 3 : platform === 1 && language === 0 ? 2 : 1
    if (best[id] && best[id].rank >= rank) continue
    const text = (platform === 1 ? raw.toString('latin1') : new TextDecoder('utf-16be').decode(raw)).replace(/\0/g, '').trim()
    if (text) best[id] = { rank, text }
  }
  return Object.fromEntries(Object.entries(best).map(([id, { text }]) => [id, text]))
}

/**
 * The version as numbers to compare, from the version name ("Version 20.0d8e1" → [20, 0, 8, 1]) because some makers,
 * Apple among them, leave the number in the head table at 1.0. That number is the fallback.
 */
export function readVersion(name, revision) {
  const match = /(\d+)\.(\d+)((?:[.a-z]\d+)*)/i.exec(name || '')
  if (!match) return [Math.trunc(revision), Math.round((revision % 1) * 1000)]
  // "1.1" and "1.100" are the same version, and 1.05 is older than 1.1: the part after the point is a decimal.
  const minor = Math.round(Number(`0.${match[2]}`) * 1000)
  return [Number(match[1]), minor, ...(match[3].match(/\d+/g) || []).map(Number)]
}

export function compareVersions(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0)
    if (difference) return difference
  }
  return 0
}

function readAxes(table) {
  const offset = table.readUInt16BE(4)
  const count = table.readUInt16BE(8)
  const size = table.readUInt16BE(10)
  return Array.from({ length: count }, (_, i) => {
    const at = offset + i * size
    const [min, standard, max] = [4, 8, 12].map(o => table.readInt32BE(at + o) / 65536)
    return { tag: tag(table, at), min, default: standard, max }
  })
}

function readChars(table) {
  const chars = new Set()
  const seen = new Set()
  const count = table.readUInt16BE(2)
  for (let i = 0; i < count; i++) {
    const platform = table.readUInt16BE(4 + i * 8)
    const encoding = table.readUInt16BE(6 + i * 8)
    const at = table.readUInt32BE(8 + i * 8)
    if (seen.has(at) || !(platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10)))) continue
    seen.add(at)
    const format = table.readUInt16BE(at)
    if (format === 4) {
      const segments = table.readUInt16BE(at + 6) / 2
      for (let s = 0; s < segments; s++) {
        const end = table.readUInt16BE(at + 14 + s * 2)
        const start = table.readUInt16BE(at + 16 + segments * 2 + s * 2)
        for (let c = start; c <= end && c < 0xffff; c++) chars.add(c)
      }
    } else if (format === 12) {
      const groups = table.readUInt32BE(at + 12)
      for (let g = 0; g < groups; g++) {
        const start = table.readUInt32BE(at + 16 + g * 12)
        const end = table.readUInt32BE(at + 20 + g * 12)
        for (let c = start; c <= end && c <= 0x10ffff; c++) chars.add(c)
      }
    }
  }
  return chars
}

export const sha256 = buf => createHash('sha256').update(buf).digest('hex')
