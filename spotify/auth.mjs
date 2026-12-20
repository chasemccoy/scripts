// Signing in to Spotify. You approve the app once in a browser, and that lasts 180 days. After that Spotify makes you
// approve it again. Everything is kept in ~/.config/spotify-archive, readable only by you, and never in this repo.
import { createHash, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const DIR = process.env.SPOTIFY_CONFIG ?? path.join(os.homedir(), '.config/spotify-archive')
const APP = path.join(DIR, 'app.json'), AUTH = path.join(DIR, 'auth.json')
const TOKEN_URL = 'https://accounts.spotify.com/api/token'
const PORT = 9900, REDIRECT = `http://127.0.0.1:${PORT}/`
// Reading only. The app can't change anything in the library.
const SCOPES = 'playlist-read-private playlist-read-collaborative user-library-read user-follow-read'
const DAYS = 180

const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
const save = (auth) => {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
  fs.writeFileSync(`${AUTH}.tmp`, JSON.stringify(auth, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(`${AUTH}.tmp`, AUTH)
  return auth
}
const post = async (body) => {
  const res = await fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body), signal: AbortSignal.timeout(30000) })
  return [res, await res.json().catch(() => ({}))]
}
const store = (json, old) => save({
  accessToken: json.access_token,
  expiresAt: Date.now() + json.expires_in * 1000,
  // Spotify replaces this each time, and the old one stops working, so it's saved straight away.
  refreshToken: json.refresh_token ?? old?.refreshToken,
  signedInAt: old?.signedInAt ?? new Date().toISOString(),
})

function clientId() {
  const id = process.env.SPOTIFY_CLIENT_ID ?? read(APP)?.clientId
  if (!id) throw new Error(`Put the app's Client ID from developer.spotify.com/dashboard in ${APP}, as {"clientId": "…"}. The app needs ${REDIRECT} as a redirect URI.`)
  return id
}

// Opens Spotify's approval page and waits for it to send the browser back here.
export async function signIn({ open = true, hours = 12 } = {}) {
  const verifier = randomBytes(48).toString('base64url'), state = randomBytes(16).toString('hex')
  const url = `https://accounts.spotify.com/authorize?${new URLSearchParams({
    client_id: clientId(), response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES, state,
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  })}`
  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, REDIRECT)
      if (u.pathname !== '/' || u.searchParams.get('state') !== state) { res.writeHead(404).end(); return }
      const ok = u.searchParams.has('code')
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' })
      res.end(`<title>Spotify archive</title><p style="font:16px system-ui;margin:3rem">${ok ? 'Signed in. You can close this tab.' : 'Not signed in. Nothing was changed.'}`)
      done(ok ? null : new Error(`Spotify said: ${u.searchParams.get('error') ?? 'no code'}`), u.searchParams.get('code'))
    })
    const timer = setTimeout(() => done(new Error(`Nobody approved the sign-in within ${hours} hours.`)), hours * 36e5)
    const done = (error, value) => { clearTimeout(timer); server.close(); error ? reject(error) : resolve(value) }
    server.on('error', (error) => done(error))
    server.listen(PORT, '127.0.0.1', () => {
      console.log(`Approve the app in a browser on this Mac:\n${url}`)
      if (open) spawn('open', [url], { stdio: 'ignore' }).on('error', () => {})
    })
  })
  const [res, json] = await post({ client_id: clientId(), grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier })
  if (!res.ok) throw new Error(`Spotify refused the sign-in: ${json.error_description ?? json.error ?? res.status}`)
  return store(json)
}

// A working access token, or null when it's time to approve the app again.
export async function accessToken({ renew = false } = {}) {
  const auth = read(AUTH)
  if (!auth?.refreshToken) return null
  if (!renew && Date.now() < auth.expiresAt - 60000) return auth.accessToken
  const [res, json] = await post({ client_id: clientId(), grant_type: 'refresh_token', refresh_token: auth.refreshToken })
  if (json.error === 'invalid_grant') return null
  if (!res.ok) throw new Error(`Spotify wouldn't renew the sign-in: ${json.error_description ?? json.error ?? res.status}`)
  return store(json, auth).accessToken
}

export const signInEnds = () => { const at = read(AUTH)?.signedInAt; return at ? new Date(Date.parse(at) + DAYS * 864e5) : null }
