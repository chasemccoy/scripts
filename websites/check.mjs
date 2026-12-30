// Opens saved pages in a real browser with the network off, and reports anything that didn't load.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { pictures } from './build.mjs'
import { readJson, sha, write } from './wayback.mjs'

const { chromium } = createRequire(path.join(process.env.AMBER_DIR ?? path.join(os.homedir(), 'Repositories/amber'), 'package.json'))('playwright')

/** Changes when any saved file of the version does. */
export function fingerprint(dir) {
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name !== 'version.json' && !e.name.startsWith('.')).map((e) => path.join(e.parentPath, e.name)).sort()
  return sha(files.map((f) => `${path.relative(dir, f)} ${sha(fs.readFileSync(f))}`).join('\n'))
}

export async function check(dir, shots, log) {
  const version = readJson(path.join(dir, 'version.json')), { name, pages } = version, names = pictures(pages.map((p) => p.file)), browser = await chromium.launch(), out = [], todo = [...pages]
  fs.mkdirSync(shots, { recursive: true })
  // A browser never draws a page exactly the same way twice, so pictures are only taken again when the saved site has changed.
  const mark = path.join(shots, 'taken-of.txt'), now = fingerprint(dir), same = fs.existsSync(mark) && fs.readFileSync(mark, 'utf8').trim() === now
  const one = async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    for (let p; (p = todo.shift()); ) {
      const tab = await context.newPage(), outside = new Set(), failed = new Set(), errors = []
      await tab.route(/^https?:/, (r) => { outside.add(r.request().url()); return r.abort() })
      tab.on('requestfailed', (r) => { if (r.url().startsWith('file:')) failed.add(decodeURI(r.url().slice(pathToFileURL(dir).href.length + 1))) })
      tab.on('pageerror', (e) => errors.push(e.message.slice(0, 150)))
      await tab.goto(pathToFileURL(path.join(dir, p.file)).href, { waitUntil: 'load', timeout: 30000 }).catch((e) => errors.push(e.message.slice(0, 150)))
      const seen = await tab.evaluate(async () => {
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 4000))])
        const families = new Set()
        for (const e of [document.body, ...document.querySelectorAll('h1,h2,h3,p,a,li,blockquote,code,nav,header')]) if (e.innerText?.trim()) families.add(getComputedStyle(e).fontFamily.split(',')[0].replace(/["']/g, '').trim())
        const faces = [...document.fonts], generic = /^(serif|sans-serif|monospace|system-ui|-apple-system|ui-.*|inherit)$/i
        return {
          sheets: document.styleSheets.length, text: document.body.innerText.trim().length,
          images: [...document.images].filter((i) => i.getAttribute('src') && !i.naturalWidth).map((i) => i.getAttribute('src')),
          lost: document.querySelectorAll('[data-missing-src],[data-missing-href]').length,
          fontErrors: faces.filter((f) => f.status === 'error').map((f) => `${f.family} ${f.weight} ${f.style}`),
          fontsLoaded: [...new Set(faces.filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, '')))],
          // First-choice fonts that no stylesheet provides: fine if they're ordinary system fonts, lost if they came from a font service.
          fontsUnprovided: [...families].filter((f) => !generic.test(f) && !faces.some((x) => x.family.replace(/["']/g, '').toLowerCase() === f.toLowerCase())),
        }
      }).catch((e) => ({ errors: e.message }))
      const picture = path.join(shots, names.get(p.file))
      if (!same || !fs.existsSync(picture)) await tab.screenshot({ path: picture, type: 'jpeg', quality: 70 }).catch(() => {})
      out.push({ url: p.url, file: p.file, ...seen, outside: [...outside], failed: [...failed], errors })
      await tab.close()
    }
    await context.close()
  }
  await Promise.all([one(), one(), one(), one()])
  await browser.close()
  out.sort((a, b) => a.file.localeCompare(b.file))
  write(path.join(shots, 'check.json'), JSON.stringify(out, null, 1) + '\n')
  // Each page says which picture is its own, and pictures of pages that aren't here any more go.
  const kept = new Set(names.values())
  for (const f of fs.readdirSync(shots)) if (f.endsWith('.jpg') && !kept.has(f)) fs.rmSync(path.join(shots, f))
  for (const p of pages) p.picture = fs.existsSync(path.join(shots, names.get(p.file))) ? names.get(p.file) : null
  write(path.join(dir, 'version.json'), JSON.stringify(version, null, 1) + '\n')
  write(mark, now + '\n')
  const count = (f) => out.filter(f).length, all = (k) => [...new Set(out.flatMap((p) => p[k] ?? []))]
  const bad = out.filter((p) => p.outside.length || p.failed.length || p.images?.length || p.lost || p.fontErrors?.length || !p.sheets)
  log(`${name}: ${out.length} pages opened, ${out.length - bad.length} complete. Without styles: ${count((p) => !p.sheets)}. With missing files: ${count((p) => p.lost || p.failed.length || p.images?.length)}. Reaching for the web: ${count((p) => p.outside.length)}.`)
  log(`   fonts loaded: ${all('fontsLoaded').join(', ') || 'none'}; failed: ${all('fontErrors').join(', ') || 'none'}; not provided by the page: ${all('fontsUnprovided').join(', ') || 'none'}`)
  return bad.length
}
