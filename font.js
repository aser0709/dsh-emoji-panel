// Host only. Build an OpenType bitmap font in memory; no font files are installed.
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const cat = (...buffers) => Buffer.concat(buffers)
const bytes = (...values) => Buffer.from(values)
const tag = (text) => Buffer.from(text, 'ascii')
const words = (...values) => {
  const b = Buffer.alloc(values.length * 2)
  values.forEach((v, i) => b.writeUInt16BE(v & 0xffff, i * 2))
  return b
}
const longs = (...values) => {
  const b = Buffer.alloc(values.length * 4)
  values.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4))
  return b
}
const uint24 = (n) => bytes(n >> 16, n >> 8, n)
const version = 0x10000
const em = 1024
const ascent = 848
const descent = em - ascent

function checksum(b) {
  let sum = 0
  for (let i = 0; i < b.length; i += 4) sum = (sum + b.readUInt32BE(i)) >>> 0
  return sum
}

function searchFields(count, size) {
  const exp = Math.floor(Math.log2(count))
  const range = (1 << exp) * size
  return words(range, exp, count * size - range)
}

function sfnt(tables) {
  const names = Object.keys(tables).sort()
  const directory = [longs(version), words(names.length), searchFields(names.length, 16)]
  const data = []
  let offset = 12 + names.length * 16
  let head
  for (const name of names) {
    const table = tables[name]
    const padded = table.length % 4 ? cat(table, Buffer.alloc(4 - table.length % 4)) : table
    if (name === 'head') head = offset
    directory.push(tag(name), longs(checksum(padded), offset, table.length))
    data.push(padded)
    offset += padded.length
  }
  const file = Buffer.concat([...directory, ...data])
  file.writeUInt32BE((0xb1b0afba - checksum(file)) >>> 0, head + 8)
  return file
}

function names() {
  const strings = ['DSH Emoji', 'Regular', 'DSH Emoji 1.0', 'DSH Emoji', 'Version 1.0', 'DSHEmoji-Regular']
  let offset = 0
  const records = strings.map((s, i) => {
    const record = words(3, 1, 0x409, i + 1, s.length * 2, offset)
    offset += s.length * 2
    return record
  })
  return cat(words(0, strings.length, 6 + strings.length * 12), ...records,
    Buffer.from(strings.join(''), 'utf16le').swap16())
}

function cmap(glyphIds) {
  const entries = [...glyphIds].sort(([a], [b]) => a - b)
  const bmp = entries.filter(([cp]) => cp < 0xffff).concat([[0xffff, 0]])
  const n = bmp.length
  const format4 = cat(words(4, 16 + 8 * n, 0, n * 2), searchFields(n, 2),
    words(...bmp.map(([cp]) => cp), 0), words(...bmp.map(([cp]) => cp)),
    words(...bmp.map(([cp, id]) => id - cp)), Buffer.alloc(n * 2))
  const format12 = cat(longs(12 << 16, 16 + entries.length * 12, 0, entries.length),
    ...entries.map(([cp, id]) => longs(cp, cp, id)))
  // Default UVS ranges: the base glyph already has the desired emoji appearance.
  const bases = entries.filter(([cp]) => /\p{Emoji}/u.test(String.fromCodePoint(cp)))
  const format14 = cat(words(14), longs(25 + 4 * bases.length, 1), uint24(0xfe0f),
    longs(21, 0, bases.length), ...bases.map(([cp]) => cat(uint24(cp), bytes(0))))
  return cat(words(0, 3, 0, 5), longs(28 + format4.length + format12.length),
    words(3, 1), longs(28), words(3, 10), longs(28 + format4.length), format4, format12, format14)
}

// GSUB type 4, required ligatures. Longest first so a family beats its shorter prefix.
function ligatures(sequences, missing) {
  const byFirst = new Map()
  for (const { ids, glyph } of sequences) {
    if (!byFirst.has(ids[0])) byFirst.set(ids[0], [])
    byFirst.get(ids[0]).push(words(glyph, ids.length, ...ids.slice(1)))
  }
  function offsetList(items, start) {
    let offset = start + 2 + items.length * 2
    const offsets = items.map((item) => { const at = offset; offset += item.length; return at })
    if (offset > 65535) throw new Error('Emoji GSUB subtable exceeds 16-bit offsets')
    return cat(words(items.length, ...offsets), ...items)
  }
  const keys = [...byFirst.keys()].sort((a, b) => a - b)
  const sets = keys.map((id) => offsetList(byFirst.get(id).sort((a, b) => b.length - a.length), 0))
  const list = offsetList(sets, 4)
  const subtable = cat(words(1, 4 + list.length), list, words(1, keys.length, ...keys))
  const scripts = cat(words(1), tag('DFLT'), words(8, 4, 0, 0, 0xffff, 1, 0))
  const features = cat(words(1), tag('rlig'), words(8, 0, 2, 0, 1))
  // Return isolated components with no picture to .notdef for browser fallback.
  // Do this *after* ligation so flags and emoji with gender signs still work.
  const fallback = cat(words(2, 6 + 2 * missing.length, missing.length), Buffer.alloc(2 * missing.length),
    words(1, missing.length, ...missing))
  const lookups = cat(words(2, 6, 14 + subtable.length, 4, 0, 1, 8), subtable,
    words(1, 0, 1, 8), fallback)
  return cat(longs(version), words(10, 10 + scripts.length, 10 + scripts.length + features.length),
    scripts, features, lookups)
}

async function bitmaps(dir, images) {
  // CBDT image format 17: SmallGlyphMetrics, length and a 64-pixel PNG.
  const offsets = [0]
  const data = [longs(0x30000)]
  for (let i = 0; i < images.length; i += 32) {
    const batch = images.slice(i, i + 32)
    const pngs = await Promise.all(batch.map(name => name && readFile(join(dir, name))))
    for (const [j, png] of pngs.entries()) {
      if (!png) { offsets.push(offsets.at(-1)); continue }
      const image = batch[j]
      if (png.readUInt32BE(16) !== 64 || png.readUInt32BE(20) !== 64) throw new Error(`Invalid dimensions: ${image}`)
      data.push(bytes(64, 64, 0, ascent / 16, 64), longs(png.length), png)
      offsets.push(offsets.at(-1) + 9 + png.length)
    }
  }
  const last = images.length - 1
  const index = cat(words(0, last), longs(8), words(1, 17), longs(4, ...offsets))
  const metrics = bytes(ascent / 16, -descent / 16, 64, 1, 0, 0, 0, 0, ascent / 16, -descent / 16, 0, 0)
  const CBLC = cat(longs(0x30000, 1, 56, index.length, 1, 0), metrics, Buffer.alloc(12),
    words(0, last), bytes(64, 64, 32, 1), index)
  return { CBLC, CBDT: Buffer.concat(data) }
}

export async function buildFont() {
  const dir = dirname(require.resolve('emoji-datasource-apple'))
  const rows = require('emoji-datasource-apple')
  const images = [null] // .notdef
  const glyphIds = new Map()
  const sequences = []
  function glyphFor(cp) {
    if (!glyphIds.has(cp)) glyphIds.set(cp, images.push(null) - 1)
    return glyphIds.get(cp)
  }
  for (const row of rows) {
    for (const entry of [row, ...Object.values(row.skin_variations || {})]) {
      if (!entry.has_img_apple) continue
      const points = entry.unified.split('-').map(x => parseInt(x, 16)).filter(cp => cp !== 0xfe0f)
      // Let the fallback fonts handle keycaps, punctuation, trademark signs and text arrows.
      if (points[0] < 0x2300 || points[0] === 0x3030 || points[0] === 0x303d) continue
      const ids = points.map(glyphFor)
      if (ids.length === 1) images[ids[0]] = entry.image
      else sequences.push({ ids, glyph: images.push(entry.image) - 1 })
    }
  }
  // Hair components have individual PNGs but no top-level records in emoji.json.
  for (let cp = 0x1f9b0; cp <= 0x1f9b3; cp++) images[glyphFor(cp)] = `${cp.toString(16)}.png`
  const missing = [...glyphIds].filter(([cp, id]) => !images[id] && cp !== 0x200d && cp < 0xe0000)
    .map(([, id]) => id).sort((a, b) => a - b)
  const count = images.length
  return sfnt({
    ...await bitmaps(join(dir, 'img', 'apple', '64'), images),
    GSUB: ligatures(sequences, missing), cmap: cmap(glyphIds), name: names(),
    head: cat(longs(version, version, 0, 0x5f0f3cf5), words(3, em), Buffer.alloc(16),
      words(0, -descent, em, ascent, 0, 8, 2, 0, 0)),
    hhea: words(1, 0, ascent, -descent, 0, em, 0, 0, em, 1, 0, 0, 0, 0, 0, 0, 0, count),
    hmtx: cat(...images.map((image, i) => words(image || !i ? em : 0, 0))),
    maxp: words(1, 0, count, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0),
    post: cat(longs(0x30000, 0), words(-80, 48), Buffer.alloc(20)),
    'OS/2': cat(words(4, em, 400, 5, 0, 660, 710, 0, 140, 660, 710, 0, 480, 50, 300, 0),
      Buffer.alloc(10), longs(0, 1 << 25, 0, 0), tag('NONE'),
      words(0xc0, Math.min(...glyphIds.keys()), 0xffff, ascent, -descent, 0, ascent, descent),
      longs(0, 0), words(512, 730, 0, 32, 16)),
  })
}
