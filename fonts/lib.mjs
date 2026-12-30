// Finding fonts, choosing which copy of each to keep, and filing them in the archive.
import fs from 'node:fs'
import path from 'node:path'
import { compareVersions, readFonts, sha256 } from './sfnt.mjs'

const FONT = /\.(otf|ttf|ttc|otc)$/i
const ASIDE = 'replaced'
const INCOMING = '.incoming'

// ---- Reading folders ----

/**
 * Every font under the given folders, and the files that couldn't be used. `cache` remembers what was in files that
 * haven't changed since, so a second run doesn't read them all again.
 */
export function scan(folders, { cache = {}, skip = [] } = {}) {
  const fonts = []
  const problems = []
  for (const folder of folders) {
    if (!fs.existsSync(folder)) continue
    for (const entry of fs.readdirSync(folder, { recursive: true, withFileTypes: true })) {
      const file = path.join(entry.parentPath, entry.name)
      if (skip.some((s) => file.startsWith(s + path.sep)) || entry.name.startsWith('.') || entry.isDirectory()) continue
      // macOS links some of its own fonts into /Library/Fonts. They come with every Mac, so they aren't ours to keep.
      if (entry.isSymbolicLink() && fs.realpathSync(file).startsWith('/System/')) continue
      if (!FONT.test(entry.name)) { problems.push({ file, reason: 'not an .otf, .ttf, .ttc or .otc file' }); continue }
      const { size, mtimeMs } = fs.statSync(file)
      const key = `${size}:${mtimeMs}`
      if (cache[file]?.key !== key) {
        try { cache[file] = { key, font: describe(fs.readFileSync(file), entry.name) } }
        catch (error) { problems.push({ file, reason: error.message }); continue }
      }
      fonts.push({ ...cache[file].font, file })
    }
  }
  return { fonts, problems }
}

/** What there is to know about one font file, as plain JSON. */
export function describe(buf, name) {
  const faces = readFonts(buf)
  const { chars, ...first } = faces[0]
  return {
    ...first,
    sha: sha256(buf),
    size: buf.length,
    ext: path.extname(name).slice(1).toLowerCase(),
    faces: faces.length,
    chars: ranges(chars),
    characters: chars.size,
  }
}

/** A set of numbers as [start, end, start, end, …], which is far shorter for a font's characters. */
export function ranges(set) {
  const out = []
  for (const n of [...set].sort((a, b) => a - b)) {
    if (out.length && out.at(-1) === n - 1) out[out.length - 1] = n
    else out.push(n, n)
  }
  return out
}

/** Whether every number in ranges b is also in ranges a. */
export function includes(a, b) {
  let i = 0
  for (let j = 0; j < b.length; j += 2) {
    while (i < a.length && a[i + 1] < b[j]) i += 2
    if (i >= a.length || a[i] > b[j] || a[i + 1] < b[j + 1]) return false
  }
  return true
}

// ---- Choosing ----

const isVariable = (font) => font.axes.length > 0
const fold = (s) => s.normalize('NFC').toLowerCase()

/** Two files with the same identity are copies or versions of one font, and only the best is kept. */
export function identity(font) {
  if (font.faces > 1) return `collection|${fold(font.family)}|${fold(font.postscript)}`
  if (isVariable(font)) return `variable|${fold(font.family)}|${font.italic}|${font.width}`
  return `static|${fold(font.family)}|${fold(font.postscript)}`
}

const span = (font) => font.axes.reduce((sum, axis) => sum + (axis.max > axis.min ? 1 : 0), 0)

/** Above zero if a is the better copy: more axes, then newer, then more characters and glyphs, then .otf over .ttf. */
export function compare(a, b) {
  return a.faces - b.faces || span(a) - span(b) || compareVersions(a.version, b.version) ||
    a.characters - b.characters || a.glyphs - b.glyphs ||
    (a.ext === 'otf') - (b.ext === 'otf') || (a.sha < b.sha ? 1 : a.sha > b.sha ? -1 : 0)
}

const OPTICAL = / (extra large|large|medium|small|display|text|micro|caption|headline|deck|subhead|poster|banner)$/
const baseOfVariable = (font) => fold(font.family).replace(/ (variable|var|vf)$/, '')
const axis = (font, tag) => font.axes.find((a) => a.tag === tag)
const WIDTHS = [0, 50, 62.5, 75, 87.5, 100, 112.5, 125, 150, 200] // OS/2 width class → the wdth axis' percentages

/** Whether a variable font can produce everything that a static font does, and is at least as new. */
export function covers(variable, font) {
  if (!isVariable(variable) || isVariable(font) || variable.faces > 1 || font.faces > 1) return false
  const base = baseOfVariable(variable)
  const family = fold(font.family)
  // "SF Pro Display" is SF Pro at a large optical size, so a variable SF Pro with an optical size axis has it.
  if (family !== base && !(axis(variable, 'opsz') && family.replace(OPTICAL, '') === base)) return false
  if (variable.italic !== font.italic && !(font.italic && (axis(variable, 'ital') || axis(variable, 'slnt')))) return false
  const within = (tag, value) => { const a = axis(variable, tag); return a && a.min <= value && value <= a.max }
  if (font.weight !== variable.weight && !within('wght', font.weight)) return false
  if (font.width !== variable.width && !within('wdth', WIDTHS[font.width])) return false
  return compareVersions(variable.version, font.version) >= 0 && includes(variable.chars, font.chars)
}

/** The fonts to keep, and for each of the others, the one that's kept instead. */
export function choose(fonts) {
  const best = new Map()
  for (const font of fonts) {
    const id = identity(font)
    if (!best.has(id) || compare(font, best.get(id)) > 0) best.set(id, font)
  }
  const kept = [...best.values()]
  const variables = kept.filter(isVariable)
  const instead = new Map() // sha → the kept font
  const keep = kept.filter((font) => {
    const by = variables.find((v) => covers(v, font))
    if (by) instead.set(font.sha, by)
    return !by
  })
  for (const font of fonts) {
    const winner = best.get(identity(font))
    if (font.sha !== winner.sha) instead.set(font.sha, instead.get(winner.sha) ?? winner)
  }
  return { keep: keep.sort((a, b) => order(a.family, b.family) || order(a.postscript, b.postscript) || order(a.sha, b.sha)), instead }
}

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// ---- The archive ----

const clean = (s) => s.normalize('NFC').replace(/[/:\\\u0000-\u001f]/g, '-').replace(/^\.+/, '').trim() || 'Unnamed'

/** Where a font goes: "Akkurat Std/AkkuratStd-Bold.otf", or for a variable font "SF Pro/SFPro-Italic[opsz,wght].ttf". */
export function place(font) {
  let stem = clean(font.postscript)
  if (isVariable(font) && font.faces === 1) {
    if (font.width === 5) stem = clean(font.family).replace(/ (Variable|VF|Var)$/i, '').replace(/ /g, '') + (font.italic ? '-Italic' : '')
    stem += `[${font.axes.map((a) => a.tag.trim()).sort().join(',')}]`
  }
  return path.join(clean(font.family), `${stem}.${font.ext}`)
}

export const versionText = (font) => /\d+\.\d+[.\da-z]*/i.exec(font.versionName)?.[0] ?? font.version.join('.')

/** Keeps two runs from working on the archive at once. Gives back a function that lets go. */
export function lock(root) {
  // Without this check, an unplugged drive would leave the archive in a plain folder on the Mac's own disk.
  if (!fs.existsSync(path.dirname(root))) throw new Error(`${path.dirname(root)} isn't there. Is Warp Core connected?`)
  fs.mkdirSync(root, { recursive: true })
  const file = path.join(root, '.updating')
  try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }) }
  catch (error) {
    if (error.code !== 'EEXIST') throw error
    let running = true
    try { process.kill(Number(fs.readFileSync(file, 'utf8')), 0) } catch (e) { running = e.code === 'EPERM' }
    if (running) throw new Error('another font-archive run is going on')
    fs.writeFileSync(file, String(process.pid))
  }
  return () => fs.rmSync(file, { force: true })
}

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (error) { if (error.code === 'ENOENT') return fallback; throw error }
}

// Files are only touched when what's in them changes, so running twice in a row leaves the archive exactly as it was.
function write(file, text) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return
  fs.writeFileSync(`${file}.tmp`, text)
  fs.renameSync(`${file}.tmp`, file)
}

/** What has to happen to bring the archive up to date with the fonts found on the Macs. Changes nothing. */
export function plan(root, found, cache) {
  // Fonts that an interrupted run left in the staging folder count as archived, so they aren't sent again or lost.
  const { fonts, problems } = scan([root], { cache, skip: [path.join(root, ASIDE)] })
  const archived = fonts.map((font) => ({ ...font, archived: true }))
  // The archive's own copy comes first, so that it's the one kept when the same file is on a Mac too.
  const { keep, instead } = choose([...archived, ...found])
  const kept = new Set(keep)
  const ours = /(^|\/)(index\.json|state\.json|README\.md)$/
  return {
    keep, instead, archived,
    wanted: keep.filter((font) => !font.archived),
    // Anything archived that lost to a better one, or that's a second copy of a file that's kept.
    aside: archived.filter((font) => !kept.has(font)),
    problems: problems.filter(({ file }) => !ours.test(file)),
  }
}

const incoming = (root, font) => path.join(root, INCOMING, `${font.sha}.${font.ext}`)

/** Moves a font into the archive's staging folder. Only bytes that match the font's hash get there. */
export function stage(root, font, buf) {
  if (sha256(buf) !== font.sha) throw new Error(`${font.postscript} changed or was damaged on the way`)
  const file = incoming(root, font)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const partial = path.join(path.dirname(file), '.partial')
  fs.writeFileSync(partial, buf)
  fs.renameSync(partial, file)
}

function free(root, relative, sha) {
  const { dir, name, ext } = path.parse(relative)
  for (let n = 1; ; n++) {
    const candidate = path.join(dir, n === 1 ? name + ext : `${name} (${n})${ext}`)
    const file = path.join(root, candidate)
    if (!fs.existsSync(file)) return candidate
    if (sha && sha256(fs.readFileSync(file)) === sha) return null // it's already there
  }
}

/** Carries out a plan once every wanted font is staged. Nothing is deleted: replaced fonts go to replaced/. */
export function apply(root, { keep, instead, aside, wanted }, { found = [], today } = {}) {
  for (const font of aside) {
    const { name, ext } = path.parse(place(font))
    const to = path.join(ASIDE, clean(font.family), `${name} ${clean(versionText(font))}${ext}`)
    const target = free(root, to, font.sha)
    if (target) {
      fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true })
      fs.renameSync(font.file, path.join(root, target))
    } else fs.rmSync(font.file) // the same bytes are already in replaced/
  }

  // Whatever isn't in its place goes through the staging folder first, so that fonts never land on each other.
  const files = new Map()
  const moving = []
  for (const font of keep) {
    const to = place(font)
    const at = font.archived ? path.relative(root, font.file) : null
    if (at && fold(at.replace(/ \(\d+\)(\.\w+)$/, '$1')) === fold(to)) { files.set(font.sha, at); continue }
    if (at && font.file !== incoming(root, font)) {
      fs.mkdirSync(path.join(root, INCOMING), { recursive: true })
      fs.renameSync(font.file, incoming(root, font))
    }
    moving.push([font, to])
  }
  for (const [font, wanted] of moving) {
    const to = free(root, wanted)
    fs.mkdirSync(path.dirname(path.join(root, to)), { recursive: true })
    fs.renameSync(incoming(root, font), path.join(root, to))
    files.set(font.sha, to)
  }
  fs.rmSync(path.join(root, INCOMING), { recursive: true, force: true })
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory() && !fs.readdirSync(path.join(root, entry.name)).length) fs.rmdirSync(path.join(root, entry.name))
  }

  const indexFile = path.join(root, 'index.json')
  const before = new Map(readJson(indexFile, []).map((entry) => [entry.sha256, entry]))
  const on = new Map()
  for (const { sha, on: machine } of found) on.set(sha, new Set(on.get(sha)).add(machine))
  const index = keep.map((font) => ({
    file: files.get(font.sha),
    family: font.family,
    style: font.style,
    postscript: font.postscript,
    version: versionText(font),
    weight: font.weight,
    width: font.width, // 1 to 9, where 5 is normal
    italic: font.italic,
    axes: isVariable(font) ? Object.fromEntries(font.axes.map((a) => [a.tag.trim(), [a.min, a.max]])) : undefined,
    fonts: font.faces > 1 ? font.faces : undefined,
    characters: font.characters,
    size: font.size,
    sha256: font.sha,
    foundOn: [...new Set([...(before.get(font.sha)?.foundOn ?? []), ...(on.get(font.sha) ?? [])])].sort(),
    added: before.get(font.sha)?.added ?? today,
  }))
  write(indexFile, JSON.stringify(index, null, 2) + '\n')
  write(path.join(root, 'README.md'), readme(index))
  return index
}

/** Writes down when a run finished. It's the only thing that changes when nothing else has, so it has a file of its own. */
export const finished = (root, when = new Date()) => write(path.join(root, 'state.json'), JSON.stringify({ lastRun: when.toISOString() }, null, 2) + '\n')

function readme(index) {
  const families = Map.groupBy(index, (entry) => entry.family)
  const rows = [...families].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([family, fonts]) => {
    const variable = fonts.filter((f) => f.axes)
    const axes = [...new Set(variable.flatMap((f) => Object.keys(f.axes)))].join(', ')
    return `| ${family.replace(/\|/g, '\\|')} | ${fonts.length} | ${axes} | ${[...new Set(fonts.map((f) => f.version))].join(', ')} |`
  })
  return `# Fonts

The best copy of every font installed on Chase's Macs or kept in the Fonts folder in iCloud Drive: ${index.length} files in ${families.size} families, one folder per family.

Run \`font-archive\` on the MacBook to bring in new fonts from both Macs. On voyager it covers voyager's fonts only. It can be run any number of
times, and it never deletes a font: when a better copy arrives, the old one moves to \`${ASIDE}/\`. A font that's put in
this folder by hand is filed and compared like any other. The code is in \`~/Repositories/scripts/fonts\`.

\`index.json\` has the details of each file, with the Macs it was found on and the day it was added. \`state.json\` has when a run last finished.

| Family | Files | Axes | Version |
| --- | --- | --- | --- |
${rows.join('\n')}
`
}
