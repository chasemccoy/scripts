// Reads newsletters out of Apple Mail's files on this Mac. It only ever reads them.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as cheerio from 'cheerio'
import { simpleParser } from 'mailparser'
import { makeViewable, toMarkdown, cleanText, words, shingles, contained, sha, today, write, frontmatter, stripTracking, isListMachinery, urlKey, slugify, readJson } from './lib.mjs'
import { rewriteHead } from './web.mjs'

const STORE = path.join(os.homedir(), 'Library/Mail')

// Finds matching messages, opening only files that are new since the last look.
function find(src, since) {
  const want = src.from.map((f) => f.toLowerCase()), found = []
  let looked = 0
  const buf = Buffer.alloc(65536)
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name)
      if (e.isDirectory()) { walk(f); continue }
      if (!e.name.endsWith('.emlx')) continue
      looked++
      if (fs.statSync(f).ctimeMs < since) continue
      const fd = fs.openSync(f, 'r'), n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd)
      const head = buf.toString('latin1', 0, n).split(/\r?\n\r?\n/, 1)[0]
      const from = head.match(/^from:.*(?:\r?\n[ \t].*)*/im)?.[0].toLowerCase() ?? ''
      if (want.some((w) => from.includes(`<${w}>`) || from.trim().endsWith(w))) found.push(f)
    }
  }
  walk(STORE)
  if (!looked) throw new Error('Apple Mail has no messages this script can read. It may need Full Disk Access.')
  return found
}

// An .emlx file is a byte count, the original message, then Apple's own notes.
export function emlFrom(file) {
  const raw = fs.readFileSync(file), nl = raw.indexOf(10)
  return raw.subarray(nl + 1, nl + 1 + parseInt(raw.toString('latin1', 0, nl), 10))
}

export async function readMessage(eml) {
  const m = await simpleParser(eml, { skipImageLinks: true })
  const html = m.html || `<html><body>${m.textAsHtml ?? ''}</body></html>`
  const $ = cheerio.load(html)
  const links = [...new Set([...$('a[href]').toArray().map((a) => $(a).attr('href')), ...((m.text ?? '').match(/https?:\/\/[^\s<>)\]]+/g) ?? [])])].map(stripTracking).filter((l) => /^https?:/.test(l) && !isListMachinery(l))
  $('style, script, title, head').remove()
  return { bulk: m.headers.has('list'), id: m.messageId ?? sha(eml), date: m.date, subject: cleanText(m.subject ?? ''), html, text: cleanText($.root().text()), links }
}

// Decides which saved piece an email belongs to, or none. A long email is the piece, so its text decides. A short one
// only points at a piece, and short ones share so much boilerplate that text would match them to each other.
export function place({ subject, short, best, score, linked, firstGone, items }) {
  if (!short) return score >= 0.45 ? best : null
  const same = items.filter((r) => bare(r.title) === bare(subject))
  return same.find((r) => r.url) ?? (firstGone ? null : linked[0]) ?? (score >= 0.45 && same.includes(best) ? best : null)
}

const bare = (s) => words(s.replace(/^.*?—\s+/, '')).join(' ')

/** One copy of each email, when the same one reached two of Chase's addresses. */
export function oneOfEach(messages) {
  const seen = new Map()
  return messages.filter((m) => {
    const k = `${m.subject} ${sha(words(m.text).join(' '))}`, had = seen.get(k)
    if (had && m.date - had < 2 * 864e5) return false
    seen.set(k, m.date); return true
  })
}

export async function mailHints(src, state) {
  const since = state.mail?.[src.name]?.since ?? 0, started = Date.now()
  const skip = (src.excludeSubjects ?? []).map((r) => new RegExp(r, 'i')), done = new Set(state.mail?.[src.name]?.seen ?? [])
  const messages = new Map()
  for (const f of find(src, since)) {
    const eml = emlFrom(f), m = await readMessage(eml)
    if (done.has(m.id) || messages.has(m.id) || skip.some((r) => r.test(m.subject))) continue
    // From an address the author also writes letters from, only what a mailing-list service sent.
    if (src.listOnly && !m.bulk) continue
    messages.set(m.id, { ...m, eml })
  }
  const sorted = [...messages.values()].sort((a, b) => a.date - b.date)
  return { messages: src.oneCopy ? oneOfEach(sorted) : sorted, links: [...messages.values()].flatMap((m) => m.links), since: started - 2 * 864e5 }
}

export async function updateMail(src, { messages, since }, { items, assets, root, state, log }) {
  const stats = { added: 0, attached: 0 }
  const texts = new Map()
  const textOf = (r) => { if (!texts.has(r.id)) texts.set(r.id, shingles(fs.readFileSync(path.join(root, 'items', r.id, 'item.md'), 'utf8').replace(/\]\([^)]*\)/g, ']'))); return texts.get(r.id) }
  const hosts = new Set(src.linkHosts ?? [])
  const st = ((state.mail ??= {})[src.name] ??= { seen: [] })
  const saved = new Set([...items.all.values()].flatMap((r) => r.emails?.map((e) => e.id) ?? []))
  for (const m of messages) {
    if (saved.has(m.id)) { st.seen.push(m.id); continue }
    const sh = shingles(m.text.replace(/https?:\/\/\S+/g, ' ')), n = words(m.text.replace(/https?:\/\/\S+/g, ' ')).length
    // The links to his own pieces, in order. The first is normally the piece the email is about.
    const own = m.links.filter((l) => { try { const u = new URL(l); return hosts.has(u.host) && u.pathname.split('/').filter(Boolean).length > 1 } catch { return false } })
    const linked = own.map((l) => items.byUrl(l) ?? findMoved(items, l)).filter(Boolean)
    let best = null, score = 0
    for (const r of items.all.values()) { const s = contained(sh, textOf(r)); if (s > score) { best = r; score = s } }
    const short = n < (src.announcementWords ?? 450)
    const firstGone = !!own[0] && !items.byUrl(own[0]) && !findMoved(items, own[0])
    let r = place({ subject: m.subject, short, best, score, linked, firstGone, items: [...items.all.values()] })
    const day = m.date.toISOString().slice(0, 10)
    if (!r) {
      const title = m.subject.replace(/^[^\p{L}\p{N}"“]+/u, '').replace(/^[A-Z ]+ — /, '')
      let id = `email/${slugify(title)}`
      if (items.all.has(id)) id += `-${day}`
      r = { id, title, date: day, series: 'email', source: src.name, captured: today(), emails: [], words: n, related: linked[0]?.url, missing: short && firstGone ? own[0] : undefined }
      stats.added++
    } else stats.attached++
    r.emails ??= []
    let base = `email-${day}`, k = 1
    while (r.emails.some((e) => e.file === base)) base = `email-${day}-${++k}`
    r.emails.push({ file: base, date: m.date.toISOString(), subject: m.subject, id: m.id })
    // The web page often says only "July 2026"; the first email about it has the day.
    if (r.url && (!r.date || (r.date.length === 7 && day.startsWith(r.date)))) r.date = day
    const dir = path.join('items', r.id), at = (f) => path.join(root, dir, f)
    const pageBase = src.base ?? 'https://email.invalid/'
    const md = await markdown(m, pageBase, dir, assets)
    write(at(`${base}.eml`), m.eml)
    write(at(`${base}.html`), await makeViewable(m.html, pageBase, dir, assets))
    if (r.series === 'email' && r.emails.length === 1) write(at('item.md'), `${frontmatter(r)}# ${r.title}\n\n${md}\n`)
    else {
      if (score < 0.9) write(at(`${base}.md`), `# ${m.subject}\n\nSent ${day}\n\n${md}\n`)
      rewriteHead(r, root)
    }
    items.save(r); texts.delete(r.id); st.seen.push(m.id)
    log(`${day}  ${String(n).padStart(5)} words  ${score.toFixed(2)}  ${m.subject.slice(0, 52).padEnd(52)} → ${r.id}${r.missing ? ' (web original missing)' : ''}`)
  }
  st.since = since
  return stats
}

// society.robinsloan.com/archive/x became www.robinsloan.com/lab/x, /notes/x or /newsletters/x.
function findMoved(items, link) {
  const u = new URL(link), slug = u.pathname.split('/').filter(Boolean).at(-1)
  if (!/^\/archive\//.test(u.pathname)) return
  for (const r of items.all.values()) if (r.url && new URL(r.url).host.endsWith(u.host.split('.').slice(-2).join('.')) && new URL(r.url).pathname.split('/').filter(Boolean).at(-1) === slug) return r
}

async function markdown(m, base, dir, assets) {
  const $ = cheerio.load(m.html)
  $('img').each((_, i) => { if (isListMachinery($(i).attr('src') ?? '')) $(i).remove() })
  for (const i of $('img[src]').toArray()) { if (/^(data|cid):/.test($(i).attr('src'))) continue; const p = await assets.add(new URL($(i).attr('src'), base).href); if (p) $(i).attr('src', path.relative(dir, p).split('/').map(encodeURIComponent).join('/')) }
  $('a[href]').each((_, a) => { const h = $(a).attr('href'); isListMachinery(h) ? $(a).removeAttr('href') : $(a).attr('href', stripTracking(h)) })
  // Email layouts are nested tables, which Markdown would otherwise run together.
  $('table, tbody, tr, td, th').each((_, t) => { t.tagName = t.name = 'div' })
  return toMarkdown($('body').html() ?? '')
}
