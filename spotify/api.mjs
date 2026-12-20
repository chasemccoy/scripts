// Reading from Spotify's Web API, slowly enough to stay inside its limits.
const API = 'https://api.spotify.com/v1'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Spotify has cut the app off for a while. Trying again straight away doesn't help, so the whole run stops.
export class CutOff extends Error {}
export class ApiError extends Error { constructor(status, message) { super(`${status} ${message}`); this.status = status } }

export class Spotify {
  // token({ renew }) gives an access token.
  constructor({ token, gap = 150, pause = sleep }) { this.token = token; this.gap = gap; this.pause = pause; this.requests = 0 }

  async get(address) {
    const url = address.startsWith('http') ? address : API + address
    // The access token must only ever go to Spotify.
    if (!url.startsWith(`${API}/`)) throw new Error(`Not a Spotify API address: ${url}`)
    let renewed = false
    for (let tries = 1; ; tries++) {
      await this.pause(this.gap)
      this.requests++
      let res
      try {
        res = await fetch(url, { headers: { authorization: `Bearer ${await this.token({ renew: renewed === 'now' })}` }, signal: AbortSignal.timeout(40000) })
      } catch (error) {
        if (error instanceof CutOff) throw error
        if (tries >= 4) throw new CutOff(`Couldn't reach Spotify (${error.cause?.code ?? error.message}).`)
        await this.pause(3000 * tries); continue
      }
      if (renewed === 'now') renewed = true
      const body = await res.json().catch(() => ({}))
      if (res.ok) return body
      const message = body.error?.message ?? res.statusText
      if (res.status === 401 && !renewed) { renewed = 'now'; continue }
      if (res.status === 429) {
        const wait = Number(res.headers.get('retry-after')) || 2
        if (body.error?.reason === 'QUOTA_EXCEEDED' || wait > 120 || tries >= 5) throw new CutOff(`Spotify's limit was reached. Try again after ${new Date(Date.now() + wait * 1000).toLocaleString('sv')}.`)
        await this.pause(wait * 1000 + 500); continue
      }
      if (res.status >= 500 && tries < 4) { await this.pause(3000 * tries); continue }
      throw new ApiError(res.status, message)
    }
  }

  // Every page of a list. `complete` is false when Spotify sent fewer entries than it says there are.
  async all(address, pick = (body) => body) {
    const items = []
    let total = 0, next = address
    while (next) { const page = pick(await this.get(next)); items.push(...page.items); total = page.total ?? items.length; next = page.next }
    return { items, complete: items.length >= total }
  }
}
