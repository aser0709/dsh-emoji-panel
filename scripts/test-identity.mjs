import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')
const pkg = JSON.parse(await read('../package.json'))
const patch = await read('../cordis.patch.yml')
const client = await read('../client.js')
assert.equal(pkg.name, 'dsh-emoji-panel-plus')
assert.match(patch, /^\s*name:\s*dsh-emoji-panel-plus\s*$/m)
assert(client.includes("id: 'dsh-emoji-panel-plus'"))
assert(client.includes("const STYLE_OWNER = 'dsh-emoji-panel-plus'"))
for (const suffix of ['recent', 'custom', 'style']) {
  assert(client.includes(`dsh-emoji-panel:${suffix}`), `existing ${suffix} storage key`)
}
console.log('Identity and existing storage keys OK')
