// font-archive — keep the best copy of every installed font on voyager's Warp Core drive, in /Volumes/Warp Core/fonts.
//
//   font-archive                bring in new fonts from this Mac, voyager and the Fonts folder in iCloud Drive
//   font-archive --dry-run      say what would change, and change nothing
//   font-archive <folder>...    look in these folders on this Mac too
//
// Only one copy of each font is kept: the one with the most axes, then the newest, then the one with the most
// characters. A static font is left out when a variable font of the same family can do everything it does. Installed
// fonts are only read, and nothing in the archive is deleted: what gets replaced moves to replaced/.
//
// On the MacBook, this runs itself on voyager over ssh and sends only the files that the archive needs.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, finished, lock, place, plan, scan, stage, versionText } from './lib.mjs'

const PROTOCOL = 1 // raise it when what the two Macs say to each other changes
const ROOT = process.env.FONT_ARCHIVE ?? '/Volumes/Warp Core/fonts'
const INSTALLED = process.env.FONT_ARCHIVE_INSTALLED?.split(':') ?? [path.join(os.homedir(), 'Library/Fonts'), '/Library/Fonts']
// Only the MacBook reads this. Voyager has the same folder, but keeps it in iCloud, so reading it would download it all.
const ICLOUD = process.env.FONT_ARCHIVE_ICLOUD ?? path.join(os.homedir(), 'Library/Mobile Documents/com~apple~CloudDocs/Fonts')
const CACHE = process.env.FONT_ARCHIVE_CACHE ?? path.join(os.homedir(), 'Library/Caches/font-archive/scan.json')
const HOST = process.env.FONT_ARCHIVE_HOST ?? 'voyager'
const REMOTE = '$HOME/.nvm/versions/node/v24.13.0/bin/node $HOME/Repositories/scripts/fonts/update.mjs'

// ---- What this Mac has ----

let cache = {}
const loadCache = () => {
  try { const saved = JSON.parse(fs.readFileSync(CACHE, 'utf8')); if (saved.protocol === PROTOCOL) cache = saved.files } catch {}
}
const saveCache = () => {
  for (const file of Object.keys(cache)) if (!fs.existsSync(file)) delete cache[file]
  fs.mkdirSync(path.dirname(CACHE), { recursive: true })
  fs.writeFileSync(`${CACHE}.${process.pid}`, JSON.stringify({ protocol: PROTOCOL, files: cache }))
  fs.renameSync(`${CACHE}.${process.pid}`, CACHE)
}
const installed = (machine, folders = []) => {
  const { fonts, problems } = scan([...INSTALLED, ...folders], { cache })
  return { fonts: fonts.map((font) => ({ ...font, on: machine })), problems: problems.map((p) => ({ ...p, on: machine })) }
}

// ---- Where the drive is ----

/** Updates the archive on this Mac's drive. `fetch` gives the bytes of each wanted font, in order. */
async function update({ fonts, problems }, { dryRun, fetch, ask = () => {} }) {
  const unlock = lock(ROOT)
  try {
    const todo = plan(ROOT, fonts, cache)
    const needed = dryRun ? [] : todo.wanted
    ask(needed)
    for (const font of needed) stage(ROOT, font, await fetch(font))
    if (!dryRun) {
      apply(ROOT, todo, { found: fonts, today: new Date().toLocaleDateString('sv') })
      finished(ROOT)
    }
    return report(todo, fonts, [...problems, ...todo.problems.map((p) => ({ ...p, on: 'the archive' }))], dryRun)
  } finally { unlock() }
}

const megabytes = (fonts) => `${Math.round(fonts.reduce((sum, font) => sum + font.size, 0) / 1e6).toLocaleString('en')} MB`

function report({ keep, wanted, aside, instead }, found, problems, dryRun) {
  const lines = []
  const list = (title, rows) => { if (rows.length) lines.push('', title, ...rows.map((row) => `  ${row}`)) }
  const families = new Map()
  for (const font of wanted) families.set(font.family, [...(families.get(font.family) ?? []), font])
  list(`${dryRun ? 'Would add' : 'Added'} ${wanted.length} (${megabytes(wanted)}):`,
    [...families].map(([family, fonts]) => `${family}: ${fonts.length === 1 ? `${path.basename(place(fonts[0]))} ${versionText(fonts[0])}` : `${fonts.length} files`}`))
  list(`${dryRun ? 'Would move' : 'Moved'} to replaced/ (${aside.length}):`, aside.map((font) => {
    const by = instead.get(font.sha)
    return `${font.postscript} ${versionText(font)}${by ? ` → ${path.basename(place(by))} ${versionText(by)}` : ' (second copy)'}`
  }))
  list('Couldn’t use:', problems.map(({ file, reason, on }) => `${file} on ${on}: ${reason}`))

  const left = [...new Map(found.filter((font) => instead.has(font.sha)).map((font) => [font.sha, font])).values()]
  const covered = left.filter((font) => !font.axes.length && instead.get(font.sha).axes.length)
  const machines = Map.groupBy(found, (font) => font.on)
  lines.push('',
    `Found ${[...machines].map(([machine, fonts]) => `${fonts.length} on ${machine}`).join(' and ') || 'no fonts'}. ` +
    `Left out ${left.length}: ${left.length - covered.length} older or lesser copies and ${covered.length} that a variable font covers.`,
    `The archive ${dryRun ? 'would have' : 'has'} ${keep.length} fonts (${megabytes(keep)})${wanted.length || aside.length ? '' : ', and nothing changed'}.`)
  return lines.join('\n').trim()
}

// ---- Between the Macs ----

/** Reads lines and then exact numbers of bytes from a stream. */
function reader(stream) {
  const chunks = stream[Symbol.asyncIterator]()
  let held = Buffer.alloc(0)
  const more = async () => { const { value, done } = await chunks.next(); if (done) throw new Error('the connection closed early'); return value }
  return {
    async line() {
      const parts = [held]
      while (!parts.at(-1).includes(10)) parts.push(await more())
      const all = Buffer.concat(parts)
      const end = all.indexOf(10)
      held = all.subarray(end + 1)
      return all.toString('utf8', 0, end)
    },
    async bytes(count) {
      const parts = [held]
      let length = held.length
      while (length < count) { const chunk = await more(); parts.push(chunk); length += chunk.length }
      const all = Buffer.concat(parts)
      held = all.subarray(count)
      return all.subarray(0, count)
    },
  }
}

/** On voyager, for the MacBook: takes its list of fonts, asks for the ones the archive needs, and files them. */
async function receive() {
  const input = reader(process.stdin)
  const say = (message) => process.stdout.write(JSON.stringify(message) + '\n')
  try {
    const { protocol, dryRun, fonts, problems } = JSON.parse(await input.line())
    if (protocol !== PROTOCOL) throw new Error('the two Macs have different versions of font-archive: pull the scripts repo on both')
    const here = installed('voyager')
    // The MacBook's come second, so a file that both have is read from voyager's own disk.
    const all = { fonts: [...here.fonts, ...fonts], problems: [...problems, ...here.problems] }
    const text = await update(all, {
      dryRun,
      ask: (needed) => say({ send: needed.filter((font) => font.on !== 'voyager').map((font) => font.file) }),
      fetch: (font) => (font.on === 'voyager' ? fs.readFileSync(font.file) : input.bytes(font.size)),
    })
    saveCache()
    say({ report: text })
  } catch (error) { say({ error: error.message }); process.exitCode = 1 }
  process.stdin.destroy() // or this would wait for the MacBook to hang up
}

/** On the MacBook: sends what this Mac has to voyager. */
async function send(found, dryRun) {
  const command = process.env.FONT_ARCHIVE_REMOTE ?? REMOTE
  const child = HOST === 'local'
    ? spawn('/bin/sh', ['-c', `${command} --receive`], { stdio: ['pipe', 'pipe', 'inherit'] })
    : spawn('ssh', ['-o', 'ConnectTimeout=10', HOST, '--', `${command} --receive`], { stdio: ['pipe', 'pipe', 'inherit'] })
  child.stdin.on('error', () => {}) // the reason is in the answer, or in ssh's own message
  const answers = reader(child.stdout)
  const answer = async () => {
    const message = JSON.parse(await answers.line().catch(() => { throw new Error('voyager stopped answering. Run it again to carry on.') }))
    if (message.error) throw new Error(message.error)
    return message
  }
  const goodbye = () => child.stdin.end()
  child.stdin.write(JSON.stringify({ protocol: PROTOCOL, dryRun, ...found }) + '\n')
  const { send: files } = await answer().catch((error) => { goodbye(); throw error })
  if (files.length) console.error(`Sending ${files.length} fonts to voyager…`)
  const result = answer()
  result.catch(() => {})
  const exited = once(child, 'exit')
  for (const file of files) {
    if (child.exitCode !== null || child.stdin.destroyed) break
    if (!child.stdin.write(fs.readFileSync(file))) await Promise.race([new Promise((resolve) => child.stdin.once('drain', resolve)), exited])
  }
  goodbye()
  return (await result).report
}

// ---- Command line ----

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log(fs.readFileSync(import.meta.filename, 'utf8').split('\n\n')[0].split('\nimport')[0].replace(/^\/\/ ?/gm, ''))
  process.exit()
}
const unknown = args.find((arg) => arg.startsWith('-') && !['--dry-run', '--receive'].includes(arg))
const folders = args.filter((arg) => !arg.startsWith('-')).map((folder) => path.resolve(folder))
const missing = folders.find((folder) => !fs.existsSync(folder))
if (unknown || missing) {
  console.error(`font-archive: ${unknown ? `there's no ${unknown} option` : `${missing} doesn't exist`}`)
  process.exit(2)
}

loadCache()
if (args.includes('--receive')) await receive()
else {
  try {
    const dryRun = args.includes('--dry-run')
    const onVoyager = process.env.FONT_ARCHIVE_HOST ? HOST === 'here' : os.userInfo().username === 'voyager'
    const found = installed(onVoyager ? 'voyager' : 'macbook', onVoyager ? folders : [ICLOUD, ...folders])
    if (!onVoyager && !fs.existsSync(ICLOUD)) found.problems.push({ file: ICLOUD, reason: 'this folder isn’t there, so it was skipped', on: 'macbook' })
    if (!onVoyager) saveCache()
    const text = onVoyager
      ? await update(found, { dryRun, fetch: (font) => fs.readFileSync(font.file) })
      : await send(found, dryRun)
    if (onVoyager) saveCache()
    console.log(text)
    if (onVoyager) console.log('This covers voyager only. Run font-archive on the MacBook to bring in its fonts too.')
  } catch (error) {
    console.error(`font-archive: ${error.message}`)
    process.exitCode = 1
  }
}
