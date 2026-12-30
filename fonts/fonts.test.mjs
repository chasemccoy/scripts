import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { choose, covers, includes, place, ranges } from './lib.mjs'
import { compareVersions, readFonts, readVersion } from './sfnt.mjs'

/** A tiny but valid enough font: just the tables that the archive reads. */
function font({ family = 'Test', style = 'Regular', ps, version = '1.000', weight = 400, width = 5, italic = false, axes = [], chars = 'abc', magic = 'OTTO' } = {}) {
  const names = { 1: family, 2: style, 5: `Version ${version}`, 6: ps ?? `${family.replace(/ /g, '')}-${style.replace(/ /g, '')}` }
  const strings = Object.entries(names).map(([id, text]) => [Number(id), Buffer.from(text, 'utf16le').swap16()])
  const name = Buffer.alloc(6 + strings.length * 12)
  name.writeUInt16BE(strings.length, 2); name.writeUInt16BE(name.length, 4)
  let offset = 0
  strings.forEach(([id, raw], i) => { [3, 1, 0x409, id, raw.length, offset].forEach((v, j) => name.writeUInt16BE(v, 6 + i * 12 + j * 2)); offset += raw.length })
  const head = Buffer.alloc(54); head.writeInt32BE(65536, 4)
  const os2 = Buffer.alloc(96); os2.writeUInt16BE(weight, 4); os2.writeUInt16BE(width, 6); os2.writeUInt16BE(italic ? 1 : 0, 62)
  const maxp = Buffer.alloc(6); maxp.writeUInt16BE(chars.length + 1, 4)
  const codes = [...chars].map((c) => c.codePointAt(0))
  const cmap = Buffer.alloc(12 + 16 + codes.length * 12)
  cmap.writeUInt16BE(1, 2); cmap.writeUInt16BE(3, 4); cmap.writeUInt16BE(10, 6); cmap.writeUInt32BE(12, 8)
  cmap.writeUInt16BE(12, 12); cmap.writeUInt32BE(codes.length, 24)
  codes.forEach((c, i) => { cmap.writeUInt32BE(c, 28 + i * 12); cmap.writeUInt32BE(c, 32 + i * 12) })
  const tables = { name: Buffer.concat([name, ...strings.map(([, raw]) => raw)]), head, 'OS/2': os2, maxp, cmap }
  if (axes.length) {
    const fvar = Buffer.alloc(16 + axes.length * 20)
    fvar.writeUInt16BE(16, 4); fvar.writeUInt16BE(axes.length, 8); fvar.writeUInt16BE(20, 10)
    axes.forEach(([tag, min, max], i) => { fvar.write(tag, 16 + i * 20, 'latin1'); [min, min, max].forEach((v, j) => fvar.writeInt32BE(v * 65536, 20 + i * 20 + j * 4)) })
    tables.fvar = fvar
  }
  const list = Object.entries(tables)
  const start = Buffer.alloc(12 + list.length * 16); start.write(magic, 0, 'latin1'); start.writeUInt16BE(list.length, 4)
  let at = start.length
  list.forEach(([tag, raw], i) => { start.write(tag, 12 + i * 16, 'latin1'); start.writeUInt32BE(at, 20 + i * 16); start.writeUInt32BE(raw.length, 24 + i * 16); at += raw.length })
  return Buffer.concat([start, ...list.map(([, raw]) => raw)])
}

/** Two Macs and a drive in a temporary folder, with the real command run between them. */
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'font-archive-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const folder of ['macbook', 'voyager', 'icloud', 'drive']) fs.mkdirSync(path.join(dir, folder))
  const root = path.join(dir, 'drive/fonts')
  const script = path.join(import.meta.dirname, 'update.mjs')
  const env = (machine) => ({ ...process.env, FONT_ARCHIVE: root, FONT_ARCHIVE_INSTALLED: path.join(dir, machine), FONT_ARCHIVE_ICLOUD: path.join(dir, 'icloud'), FONT_ARCHIVE_CACHE: path.join(dir, `${machine}.json`) })
  const run = (machine, ...args) => {
    const remote = Object.entries(env('voyager')).filter(([k]) => k.startsWith('FONT_')).map(([k, v]) => `${k}='${v}'`).join(' ')
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8', timeout: 20_000, env: { ...env(machine), FONT_ARCHIVE_HOST: machine === 'voyager' ? 'here' : 'local', FONT_ARCHIVE_REMOTE: `${remote} '${process.execPath}' '${script}'` },
    })
    return { ...result, out: result.stdout + result.stderr }
  }
  const files = () => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(root, path.join(e.parentPath, e.name))).sort()
  const fonts = () => files().filter((f) => !['index.json', 'state.json', 'README.md'].includes(f))
  // Everything but the date of the last run, which is the one thing that always changes.
  const state = () => files().filter((f) => f !== 'state.json').map((f) => { const s = fs.statSync(path.join(root, f)); return [f, s.size, s.mtimeMs, s.ino].join() })
  const put = (where, name, data) => { const file = path.join(dir, where, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data) }
  return { dir, root, run, fonts, state, put, index: () => JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8')), lastRun: () => JSON.parse(fs.readFileSync(path.join(root, 'state.json'), 'utf8')).lastRun }
}

const read = (options) => { const { chars, ...rest } = readFonts(font(options))[0]; return { ...rest, faces: 1, ext: 'otf', sha: JSON.stringify(options), chars: ranges(chars), characters: chars.size } }

test('reads versions the way font makers write them', () => {
  const newer = (a, b) => assert.ok(compareVersions(readVersion(a, 1), readVersion(b, 1)) > 0, `${a} > ${b}`)
  newer('Version 18.0d1e1', '12.0d2e3')
  newer('Version 20.0d10e1', 'Version 20.0d8e1')
  newer('Version 1.1', 'Version 1.05')
  newer('Version 2.000;PS 001.000;hotconv 1.0.88', 'Version 1.900')
  assert.equal(compareVersions(readVersion('Version 1.1', 1), readVersion('1.100', 1)), 0)
  assert.deepEqual(readVersion('', 2.5), [2, 500])
})

test('compares sets of characters', () => {
  const a = ranges(new Set([1, 2, 3, 7, 9, 10]))
  assert.deepEqual(a, [1, 3, 7, 7, 9, 10])
  assert.ok(includes(a, [2, 3, 9, 9]))
  assert.ok(!includes(a, [3, 4]))
  assert.ok(!includes(a, [11, 11]))
  assert.ok(includes(a, []))
})

test('a variable font replaces only the static fonts it can stand in for', () => {
  const variable = read({ family: 'Foo Variable', version: '2.0', axes: [['wght', 100, 700], ['opsz', 10, 40]], chars: 'abcd' })
  const yes = [{ weight: 700, style: 'Bold' }, { family: 'Foo Display' }, { version: '2.0' }]
  const no = [{ weight: 900, style: 'Black' }, { italic: true, style: 'Italic' }, { width: 3 }, { version: '2.1' }, { chars: 'abz' }, { family: 'Foo Mono' }]
  for (const o of yes) assert.ok(covers(variable, read({ family: 'Foo', ...o })), JSON.stringify(o))
  for (const o of no) assert.ok(!covers(variable, read({ family: 'Foo', ...o })), JSON.stringify(o))
  assert.ok(!covers(read({ family: 'Foo', axes: [['wght', 100, 900]], chars: 'abc' }), read({ family: 'Foo Display' })), 'no optical size axis')
  assert.ok(covers(read({ family: 'Foo VF', axes: [['wght', 100, 900], ['ital', 0, 1]] }), read({ family: 'Foo', italic: true, style: 'Italic' })))
})

test('more axes win over a newer version, and the order fonts are found in does not matter', () => {
  const a = read({ family: 'Foo', axes: [['wght', 100, 900], ['wdth', 50, 100]], version: '1.0' })
  const b = read({ family: 'Foo', axes: [['wght', 100, 900]], version: '2.0' })
  assert.deepEqual(choose([a, b]).keep, [a])
  assert.deepEqual(choose([b, a]).keep, [a])
  assert.equal(place(a), 'Foo/Foo[wdth,wght].otf')
})

test('merges both Macs, and a second run changes nothing', (t) => {
  const { run, fonts, state, put, index } = setup(t)
  const same = font({ family: 'Same' })
  put('macbook', 'Same.otf', same)
  put('voyager', 'other name.otf', same)
  put('macbook', 'Old.otf', font({ family: 'Aged', version: '1.0' }))
  put('voyager', 'New.otf', font({ family: 'Aged', version: '1.2' }))
  put('macbook', 'Mac only.otf', font({ family: 'Mac' }))
  put('macbook', 'note.txt', 'hello')
  put('macbook', 'broken.ttf', 'not a font at all')

  const dry = run('macbook', '--dry-run')
  assert.equal(dry.status, 0, dry.out)
  assert.match(dry.out, /Would add 3/)
  assert.deepEqual(fonts(), [])

  const first = run('macbook')
  assert.equal(first.status, 0, first.out)
  assert.deepEqual(fonts(), ['Aged/Aged-Regular.otf', 'Mac/Mac-Regular.otf', 'Same/Same-Regular.otf'])
  assert.equal(index()[0].version, '1.2')
  assert.deepEqual(index().map((f) => f.foundOn), [['voyager'], ['macbook'], ['macbook', 'voyager']])
  assert.match(first.out, /note\.txt on macbook: not an/)
  assert.match(first.out, /broken\.ttf on macbook: not an OpenType/)

  const before = state()
  for (const machine of ['macbook', 'voyager', 'macbook']) {
    const again = run(machine)
    assert.equal(again.status, 0, again.out)
    assert.match(again.out, /nothing changed/)
    assert.deepEqual(state(), before)
  }
})

test('writes down when a run last finished, from either Mac, and not when it only looked or failed', (t) => {
  const { root, run, put, lastRun } = setup(t)
  put('macbook', 'a.otf', font({ family: 'Foo' }))
  run('macbook', '--dry-run')
  assert.ok(!fs.existsSync(path.join(root, 'state.json')))
  let before = new Date().toISOString()
  for (const machine of ['macbook', 'voyager', 'macbook']) {
    const result = run(machine)
    assert.equal(result.status, 0, result.out)
    assert.doesNotMatch(result.out, /state\.json/) // it isn't taken for a font that can't be read
    assert.ok(lastRun() > before, `${lastRun()} > ${before}`)
    before = lastRun()
  }
  run('macbook', '--dry-run')
  put('drive/fonts', '.updating', String(process.pid))
  assert.equal(run('macbook').status, 1)
  assert.equal(lastRun(), before)
})

test('a better copy moves the old one aside, and uninstalled fonts stay', (t) => {
  const { dir, run, fonts, state, put } = setup(t)
  put('macbook', 'a.otf', font({ family: 'Foo', version: '1.0' }))
  put('macbook', 'b.otf', font({ family: 'Foo', style: 'Black', weight: 900, version: '1.0' }))
  run('macbook')
  fs.rmSync(path.join(dir, 'macbook/a.otf'))
  put('macbook', 'v.ttf', font({ family: 'Foo Variable', version: '2.0', axes: [['wght', 100, 700]], magic: 'true' }))
  const result = run('macbook')
  assert.match(result.out, /Foo-Regular 1\.0 → Foo\[wght\]\.ttf 2\.0/)
  assert.deepEqual(fonts(), ['Foo Variable/Foo[wght].ttf', 'Foo/Foo-Black.otf', 'replaced/Foo/Foo-Regular 1.0.otf'])
  const before = state()
  run('macbook')
  assert.deepEqual(state(), before)
})

test('fonts put in the archive by hand are filed, copies included', (t) => {
  const { run, fonts, state, put, root } = setup(t)
  put('voyager', 'a.otf', font({ family: 'Foo' }))
  run('voyager')
  put('drive/fonts', 'dropped.otf', font({ family: 'Bar' }))
  put('drive/fonts', 'copy.otf', font({ family: 'Foo' }))
  put('drive/fonts', 'Foo/LICENSE.txt', 'keep me')
  run('voyager')
  assert.ok(['Bar/Bar-Regular.otf', 'Foo/Foo-Regular.otf', 'Foo/LICENSE.txt'].every((f) => fonts().includes(f)), fonts().join())
  assert.equal(fonts().filter((f) => !f.startsWith('replaced/')).length, 3)
  const before = state()
  run('voyager')
  assert.deepEqual(state(), before)
  assert.ok(!fs.existsSync(path.join(root, '.incoming')))
})

test('an interrupted run carries on, even with a font that is no longer installed', (t) => {
  const { run, fonts, put } = setup(t)
  put('voyager', 'a.otf', font({ family: 'Foo' }))
  put('drive/fonts/.incoming', 'abc.otf', font({ family: 'Gone' }))
  put('drive/fonts/.incoming', '.partial', 'half a fo')
  put('drive/fonts', '.updating', '999999')
  const result = run('macbook')
  assert.equal(result.status, 0, result.out)
  assert.deepEqual(fonts(), ['Foo/Foo-Regular.otf', 'Gone/Gone-Regular.otf'])
})

test('refuses to run without the drive, or while another run is going', (t) => {
  const { dir, root, run, put } = setup(t)
  put('drive/fonts', '.updating', String(process.pid))
  assert.match(run('macbook').out, /another font-archive run/)
  fs.rmSync(path.dirname(root), { recursive: true })
  const result = run('macbook')
  assert.equal(result.status, 1)
  assert.match(result.out, /Is Warp Core connected/)
  assert.ok(!fs.existsSync(path.join(dir, 'drive')))
})

test('the iCloud folder is always read from the MacBook, and never from voyager', (t) => {
  const { dir, run, fonts, state, put } = setup(t)
  put('macbook', 'a.otf', font({ family: 'Both', version: '1.0' }))
  put('icloud', 'a.otf', font({ family: 'Both', version: '1.1' }))
  put('icloud', 'Sub/b.otf', font({ family: 'Only here' }))
  run('voyager')
  assert.deepEqual(fonts(), [])
  const result = run('macbook')
  assert.equal(result.status, 0, result.out)
  assert.deepEqual(fonts(), ['Both/Both-Regular.otf', 'Only here/Onlyhere-Regular.otf'])
  fs.rmSync(path.join(dir, 'icloud'), { recursive: true })
  const without = run('macbook')
  assert.equal(without.status, 0, without.out)
  assert.match(without.out, /icloud on macbook: this folder isn’t there/)
  assert.equal(fonts().length, 2)
})
