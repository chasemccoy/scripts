#!/usr/bin/env node
// website-archive list <site>              what the Wayback Machine holds, by year (asked once, then kept)
// website-archive crawl <site> [from year] [to year]  finds what Common Crawl holds, for versions with "archive": "commoncrawl"
// website-archive build <site> [version…]  builds the versions described in the site's site.json
// website-archive snapshot <site> <version> <folder>  saves a site built from its own source, from the folder it was built into
// website-archive check <site> [version…]  opens every page with the network off and reports what's broken
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Copies, Version, keyOf, pad } from './build.mjs'
import { CommonCrawl, search } from './crawl.mjs'
import { LocalSite } from './local.mjs'
import { writeIndex } from './index.mjs'
import { Refused, Wayback, readJson, write } from './wayback.mjs'

const [command, name, ...rest] = process.argv.slice(2)
const library = process.env.WEBSITES_DIR ?? '/Volumes/Warp Core/archives/websites'
if (!['list', 'crawl', 'build', 'snapshot', 'check'].includes(command) || !name) { console.error('usage: website-archive list|crawl|build|snapshot|check <site> [version…]'); process.exit(1) }
const root = path.join(library, name), site = readJson(path.join(root, 'site.json'), null)
if (!site) { console.error(`There's no ${path.join(root, 'site.json')}. If the drive isn't connected, connect it first.`); process.exit(2) }
const log = (s) => console.log(s), wayback = new Wayback(root, { log })
const names = command === 'snapshot' ? rest.slice(0, 1) : rest
const chosen = (site.versions ?? []).filter((v) => !names.length || names.includes(v.name))

// The Wayback Machine sees one visitor however many of these run, so only one may.
const lock = path.join(library, '.lock')
const holder = Number(fs.existsSync(lock) && fs.readFileSync(lock, 'utf8'))
if (command !== 'check') {
  if (holder) { let alive = true; try { process.kill(holder, 0) } catch (e) { alive = e.code === 'EPERM' } if (alive) { console.error(`Already running (${holder}).`); process.exit(3) } }
  fs.writeFileSync(lock, String(process.pid)); process.on('exit', () => fs.rmSync(lock, { force: true })); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130))
}

const copies = async () => {
  const all = []
  for (const h of new Set(site.hosts.map((h) => h.replace(/^www\d?\./, '')))) {
    const f = path.join(root, 'captures', `${h}.json`)
    let l = readJson(f, null)
    if (!l) { l = await wayback.list(h); write(f, '[\n' + l.map((c) => JSON.stringify(c)).join(',\n') + '\n]\n') }
    all.push(...l)
  }
  return all
}

try {
  if (command === 'crawl') {
    const all = await search(root, site.hosts, { from: Number(rest[0] ?? 2008), to: Number(rest[1] ?? 2100), log })
    log(`${all.length} copies, ${new Set(all.filter((c) => c.status === '200').map((c) => keyOf(c.url))).size} different pages and files`)
  } else if (command === 'list') {
    const all = await copies(), years = {}
    for (const c of all) { if (c.status !== '200') continue; const y = (years[c.timestamp.slice(0, 4)] ??= { pages: new Set(), files: new Set(), home: new Set() }); (/html/.test(c.mime) ? y.pages : y.files).add(keyOf(c.url)); if (/html/.test(c.mime) && keyOf(c.url) === keyOf(`http://${new URL(c.url).host}/`)) y.home.add(c.digest) }
    log(`${all.length} copies`)
    for (const [y, v] of Object.entries(years).sort()) log(`${y}: ${v.pages.size} pages, ${v.files.size} files, ${v.home.size} different home pages`)
  } else if (command === 'build' || command === 'snapshot') {
    if (command === 'snapshot' && (!chosen.length || !fs.existsSync(rest[1] ?? ''))) { console.error('usage: website-archive snapshot <site> <version in site.json> <folder it was built into>'); process.exit(1) }
    const built = command === 'snapshot' && new LocalSite(root, rest[1], { host: site.hosts[0], at: pad(chosen[0].at), log })
    // Each archive is only opened if a version needs it, so building one from Common Crawl never asks the Wayback Machine for anything.
    const open = {}, archive = async (v) => {
      if (built) return (open.built ??= { from: built, have: new Copies(built.list()) })
      if (v.archive === 'commoncrawl') { if (!open.crawl) { const from = new CommonCrawl(root, { log }); open.crawl = { from, have: new Copies(from.list()) } } return open.crawl }
      return (open.wayback ??= { from: wayback, have: new Copies(await copies()) })
    }
    // Snapshots are made from a build that isn't here any more, so only "snapshot" makes them again.
    for (const v of built ? chosen : chosen.filter((v) => !v.built)) {
      const { from, have } = await archive(v)
      // Built to the side and swapped in, so a run that's refused half way leaves the last good one alone.
      const out = path.join(root, 'versions', v.name), next = path.join(root, 'versions', `.${v.name}.next`)
      fs.rmSync(next, { recursive: true, force: true })
      const r = await new Version({ site, v, copies: have, wayback: from, out: next, shots: path.join(root, 'screenshots', v.name), log, sources: (v.sources ?? []).map((s) => path.join(root, 'source', s)) }).build()
      if (!r.pages.length) { log(`${v.name}: no pages found, nothing saved`); fs.rmSync(next, { recursive: true, force: true }); continue }
      fs.rmSync(out, { recursive: true, force: true }); fs.renameSync(next, out)
      log(`${v.name}: ${r.pages.length} pages, ${r.files} files, ${Object.keys(r.missing).length} missing, ${r.borrowed.length} from the site's own source`)
    }
    writeIndex(library)
    // One for the site and one for the whole archive, which Bridge reads. Written last, so a new date means everything else is in place.
    for (const d of [root, library]) write(path.join(d, 'state.json'), JSON.stringify({ lastRun: new Date().toISOString() }) + '\n')
  } else {
    const { check } = await import('./check.mjs')
    let bad = 0
    for (const v of chosen) if (fs.existsSync(path.join(root, 'versions', v.name))) bad += await check(path.join(root, 'versions', v.name), path.join(root, 'screenshots', v.name), log)
    writeIndex(library)
    process.exitCode = bad ? 4 : 0
  }
} catch (error) {
  if (!(error instanceof Refused)) throw error
  log(`${error.message}\nStopped after ${wayback.requests} requests. What was fetched is kept, so the next run carries on from here.`)
  process.exitCode = 75
}
