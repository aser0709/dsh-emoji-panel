// Run with node scripts/test-font.mjs after installing the pinned data package.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { apply } from '../index.js'

const client = await readFile(new URL('../client.js', import.meta.url), 'utf8')
let route, dispose
apply({
  effect(register) { dispose = register() },
  webServer: { register(value) { route = value; return () => { route = null } } },
})
assert.equal(route.auth, 'required')
assert.equal(route.kind, 'exact')
assert(client.includes(route.path))
const response = await route.resource()
assert.equal(response.status, 200)
assert.equal(response.headers.get('Content-Type'), 'font/ttf')
const font = Buffer.from(await response.arrayBuffer())
dispose()
assert.equal(route, null)

let checksum = 0
for (let i = 0; i < font.length; i += 4) checksum = (checksum + font.readUInt32BE(i)) >>> 0
assert.equal(checksum, 0xb1b0afba)
const tables = new Map()
for (let i = 0; i < font.readUInt16BE(4); i++) {
  const at = 12 + i * 16
  tables.set(font.toString('ascii', at, at + 4), font.readUInt32BE(at + 8))
}
for (const name of ['GSUB', 'CBLC', 'CBDT', 'cmap']) assert(tables.has(name), name)
const cmap = tables.get('cmap')
const format12 = cmap + font.readUInt32BE(cmap + 24)
assert.equal(font.readUInt16BE(format12), 12)
const supported = new Set()
for (let i = 0; i < font.readUInt32BE(format12 + 12); i++) {
  const at = format12 + 16 + 12 * i
  assert.equal(font.readUInt32BE(at), font.readUInt32BE(at + 4)) // one code point per group
  supported.add(font.readUInt32BE(at))
}
const groups = client.split('const GROUP_DEFS = [')[1].split('const RU_EMOJI')[0]
const picker = Array.from(groups.matchAll(/^\s*'([^ ]+) /gm), match => match[1])
assert.equal(picker.length, 216)
for (const emoji of picker) assert(supported.has(emoji.codePointAt(0)), emoji)
for (const text of '0123456789#*©®™ABCПривет') assert(!supported.has(text.codePointAt(0)), text)
console.log(`Font OK: ${picker.length} picker entries, ${font.length} bytes`)
