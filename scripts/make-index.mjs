// Generate the Git-backed DSH index after the release commit exists.
// Usage: node scripts/make-index.mjs <full 40-character release commit>
// Commit and publish the resulting index separately from the release commit.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const commit = process.argv[2]
if (!/^[0-9a-f]{40}$/.test(commit || '') || process.argv.length !== 3) {
  throw new Error('Provide exactly one full lowercase 40-character release commit SHA')
}
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
if (git('rev-parse', '--verify', `${commit}^{commit}`) !== commit) {
  throw new Error('The supplied SHA must identify a commit, not a tag object')
}
const pkg = JSON.parse(git('show', `${commit}:package.json`))
if (pkg.name !== 'dsh-emoji-panel-plus' || !pkg.version || !pkg.engines?.dsh) {
  throw new Error('Release commit has unexpected package name, version or DSH requirement')
}
const url = pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')
if (url !== 'https://github.com/aser0709/dsh-emoji-panel') {
  throw new Error('Unexpected repository URL in release commit')
}
const publishTimestamp = Number(git('show', '-s', '--format=%ct', commit))
if (!Number.isSafeInteger(publishTimestamp) || publishTimestamp <= 0) {
  throw new Error('Invalid release commit timestamp')
}
const out = join(root, 'index.json')
const previous = JSON.parse(readFileSync(out, 'utf8'))
const entry = previous.plugins?.find((plugin) => plugin.name === pkg.name)
const versions = entry?.versions || []
const existing = versions.find((version) => version.version === pkg.version)
if (existing && (existing.source?.type !== 'git' || existing.source.commit !== commit || existing.source.url !== url)) {
  throw new Error(`Version ${pkg.version} already points to a different source`)
}
const current = { version: pkg.version, publishTimestamp, source: { type: 'git', url, commit }, engines: { dsh: pkg.engines.dsh } }
const index = {
  format: 1,
  title: { en: 'Emoji panel Plus', ru: 'Панель эмодзи Plus' },
  metadata: { categories: { ui: { title: { en: 'User interface', ru: 'Интерфейс' } } } },
  plugins: [{
    name: pkg.name,
    title: { en: 'Emoji panel Plus', ru: 'Панель эмодзи Plus', zh: '表情面板 Plus' },
    description: { en: pkg.description, ru: 'Панель эмодзи с поиском, недавними и библиотекой мемов.', zh: '输入框表情面板，带搜索、最近使用和自定义表情。' },
    icon: 'https://raw.githubusercontent.com/aser0709/dsh-emoji-panel/main/icon.svg',
    author: pkg.author,
    homepage: pkg.homepage,
    repository: { url },
    metadata: { category: 'ui' },
    versions: [current, ...versions.filter((version) => version.version !== pkg.version)],
  }],
}
writeFileSync(out, JSON.stringify(index, null, 2) + '\n', 'utf8')
console.log(`Updated index: ${pkg.name} ${pkg.version} at ${commit}`)
