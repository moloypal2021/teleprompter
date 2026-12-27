// YouTube Data API v3: OAuth 2.0 with PKCE on a loopback redirect, token
// refresh and a chunked resumable upload. Tokens are never logged.
import { createHash, randomBytes } from 'node:crypto'
import http from 'node:http'
import { open, stat } from 'node:fs/promises'
import { extname } from 'node:path'

const SCOPE = 'https://www.googleapis.com/auth/youtube'
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const API_URL = 'https://www.googleapis.com/youtube/v3'
const UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3'
const CHUNK_SIZE = 8 * 1024 * 1024 // must be a multiple of 256 KB
const OAUTH_TIMEOUT_MS = 5 * 60 * 1000

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64url')
}

export function reconnectError(detail = '') {
  const error = new Error(
    `Reconnect YouTube: the connection expired or was revoked.${detail ? ` (${detail})` : ''}`
  )
  error.code = 'RECONNECT'
  return error
}

function apiError(status, text, label) {
  let message = ''
  try {
    const parsed = JSON.parse(text)
    message = parsed?.error?.message ?? parsed?.error_description ?? parsed?.message ?? ''
  } catch {
    message = ''
  }
  if (!message) message = String(text || '').slice(0, 300) || `HTTP ${status}`
  return new Error(`${label} failed (${status}): ${message}`)
}

async function postToken(params) {
  let response
  try {
    response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString()
    })
  } catch {
    throw new Error('Could not reach Google. Check your internet connection.')
  }
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = null
  }
  return { ok: response.ok, status: response.status, json, text }
}

async function fetchChannel(accessToken) {
  let response
  try {
    response = await fetch(`${API_URL}/channels?part=snippet&mine=true`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    })
  } catch {
    throw new Error('Could not reach YouTube. Check your internet connection.')
  }
  const text = await response.text()
  if (!response.ok) throw apiError(response.status, text, 'YouTube channel lookup')
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('YouTube returned an unreadable answer.')
  }
  const item = parsed?.items?.[0]
  if (!item) throw new Error('This Google account has no YouTube channel.')
  return { channelId: item.id, channelTitle: item.snippet?.title ?? 'YouTube channel' }
}

/** Open the system browser and wait for the loopback redirect. */
export function oauthConnect({ clientId, clientSecret, openExternal }) {
  return new Promise((resolve, reject) => {
    if (!clientId || !clientSecret) {
      reject(new Error('Add your Google OAuth Client ID and Client Secret in Settings first.'))
      return
    }
    const verifier = base64url(randomBytes(32))
    const challenge = base64url(createHash('sha256').update(verifier).digest())
    const state = base64url(randomBytes(16))
    let redirectUri = ''
    let settled = false
    let timer = 0

    const server = http.createServer(async (req, res) => {
      let url
      try {
        url = new URL(req.url, 'http://127.0.0.1')
      } catch {
        res.writeHead(400)
        res.end()
        return
      }
      if (url.pathname !== '/callback') {
        res.writeHead(404)
        res.end()
        return
      }
      const page = (message) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(
          `<!doctype html><html><head><meta charset="utf-8"><title>Teleprompter</title></head>` +
            `<body style="margin:0;background:#000;color:#f5f5f5;font-family:Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh">` +
            `<div style="text-align:center;max-width:420px"><h2>Teleprompter</h2><p>${message}</p></div></body></html>`
        )
      }
      if (url.searchParams.get('error')) {
        page('YouTube connection was cancelled. You can close this tab.')
        finish(new Error('YouTube connection was cancelled.'))
        return
      }
      if (url.searchParams.get('state') !== state) {
        page('This sign-in link is not valid. You can close this tab.')
        return
      }
      const code = url.searchParams.get('code')
      if (!code) {
        page('No sign-in code was returned. You can close this tab.')
        return
      }
      try {
        const token = await postToken({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: verifier
        })
        if (!token.ok || !token.json?.access_token) {
          page('YouTube sign-in failed. You can close this tab.')
          finish(apiError(token.status, token.text, 'Google sign-in'))
          return
        }
        const accessToken = token.json.access_token
        const refreshToken = token.json.refresh_token
        if (!refreshToken) {
          page('Google did not return a refresh token. Close this tab, remove Teleprompter from your Google permissions, and connect again.')
          finish(
            new Error(
              'Google did not return a refresh token. Remove Teleprompter from your Google account permissions and connect again.'
            )
          )
          return
        }
        const channel = await fetchChannel(accessToken)
        page('YouTube connected. You can close this tab and return to Teleprompter.')
        finish(null, {
          refreshToken,
          accessToken,
          expiresAt: Date.now() + (Number(token.json.expires_in) || 3600) * 1000,
          channelId: channel.channelId,
          channelTitle: channel.channelTitle
        })
      } catch (error) {
        page('YouTube sign-in failed. You can close this tab.')
        finish(error)
      }
    })

    function finish(error, value) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        server.close()
      } catch {
        // Already closed.
      }
      if (error) reject(error)
      else resolve(value)
    }

    server.once('error', (error) => finish(new Error(`Could not start the local sign-in server: ${error.message}`)))
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      redirectUri = `http://127.0.0.1:${port}/callback`
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: SCOPE,
        access_type: 'offline',
        prompt: 'consent',
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256'
      })
      timer = setTimeout(() => finish(new Error('YouTube sign-in timed out.')), OAUTH_TIMEOUT_MS)
      Promise.resolve(openExternal(`${AUTH_URL}?${params.toString()}`)).catch(() => {
        finish(new Error('Could not open the browser for YouTube sign-in.'))
      })
    })
  })
}

export async function refreshAccessToken({ clientId, clientSecret, refreshToken }) {
  if (!clientId || !clientSecret) {
    throw new Error('Add your Google OAuth Client ID and Client Secret in Settings.')
  }
  if (!refreshToken) throw reconnectError()
  const token = await postToken({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  })
  if (!token.ok || !token.json?.access_token) {
    if (token.json?.error === 'invalid_grant') throw reconnectError('invalid_grant')
    throw apiError(token.status, token.text, 'YouTube token refresh')
  }
  return {
    accessToken: token.json.access_token,
    expiresAt: Date.now() + (Number(token.json.expires_in) || 3600) * 1000
  }
}

function videoMime(path) {
  const types = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm',
    '.avi': 'video/x-msvideo',
    '.wmv': 'video/x-ms-wmv',
    '.flv': 'video/x-flv',
    '.mpg': 'video/mpeg',
    '.mpeg': 'video/mpeg',
    '.3gp': 'video/3gpp'
  }
  return types[extname(path).toLowerCase()] || 'application/octet-stream'
}

function imageMime(path) {
  return extname(path).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg'
}

export function buildDescription(details) {
  const description = details.description || ''
  const tags = (details.hashtags || []).filter(Boolean)
  if (!tags.length) return description
  const missing = tags.filter((tag) => !description.includes(`#${tag}`))
  if (!missing.length) return description
  return `${description}${description.trim() ? '\n\n' : ''}${missing.map((tag) => `#${tag}`).join(' ')}`
}

/** Resumable upload with chunked PUT requests. Returns the new YouTube video id. */
export async function uploadVideo({ accessToken, video, filePath, onProgress = () => {} }) {
  const info = await stat(filePath)
  const total = info.size
  if (!Number.isFinite(total) || total <= 0) throw new Error('The video file is empty.')

  const details = video.details
  const snippet = {
    title: (details.title || video.title || 'Untitled').slice(0, 100),
    description: buildDescription(details).slice(0, 5000),
    categoryId: details.categoryId || '22',
    defaultLanguage: details.language || 'en'
  }
  if (details.tags?.length) snippet.tags = details.tags
  const status = {
    privacyStatus: details.privacy || 'private',
    selfDeclaredMadeForKids: details.madeForKids === true
  }
  if (details.publishAt) {
    status.privacyStatus = 'private'
    status.publishAt = details.publishAt
  }

  const mime = videoMime(filePath)
  let start
  try {
    start = await fetch(`${UPLOAD_URL}/videos?uploadType=resumable&part=snippet,status`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(total),
        'X-Upload-Content-Type': mime
      },
      body: JSON.stringify({ snippet, status })
    })
  } catch {
    throw new Error('Could not reach YouTube. Check your internet connection.')
  }
  if (start.status === 401) throw reconnectError('unauthorized')
  if (!start.ok) throw apiError(start.status, await start.text(), 'Upload start')
  const location = start.headers.get('location')
  if (!location) throw new Error('YouTube did not return an upload URL.')

  const handle = await open(filePath, 'r')
  try {
    let offset = 0
    let guard = 0
    const maxSteps = Math.ceil(total / CHUNK_SIZE) * 4 + 20
    onProgress(0)
    while (guard < maxSteps) {
      guard += 1
      const size = Math.min(CHUNK_SIZE, total - offset)
      const chunk = Buffer.alloc(size)
      await handle.read(chunk, 0, size, offset)
      const end = offset + size - 1
      let response
      try {
        response = await fetch(location, {
          method: 'PUT',
          headers: {
            'Content-Type': mime,
            'Content-Length': String(size),
            'Content-Range': `bytes ${offset}-${end}/${total}`
          },
          body: chunk
        })
      } catch {
        throw new Error('The upload was interrupted. Check your internet connection and retry.')
      }
      if (response.status === 200 || response.status === 201) {
        const result = await response.json()
        onProgress(100)
        if (!result?.id) throw new Error('YouTube did not return a video id.')
        return result.id
      }
      if (response.status === 308) {
        const range = response.headers.get('range')
        if (range) {
          const lastByte = Number(range.split('-')[1])
          if (Number.isFinite(lastByte)) offset = lastByte + 1
        }
        onProgress(Math.min(99, Math.round((offset / total) * 100)))
        continue
      }
      if (response.status === 401) throw reconnectError('unauthorized')
      throw apiError(response.status, await response.text(), 'Upload')
    }
    throw new Error('The upload did not finish. Please retry.')
  } finally {
    await handle.close()
  }
}

export async function setThumbnail({ accessToken, youtubeVideoId, thumbnailPath }) {
  let bytes
  try {
    bytes = await (await import('node:fs/promises')).readFile(thumbnailPath)
  } catch {
    throw new Error('The thumbnail file could not be read.')
  }
  let response
  try {
    response = await fetch(`${UPLOAD_URL}/thumbnails/set?videoId=${encodeURIComponent(youtubeVideoId)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': imageMime(thumbnailPath),
        'Content-Length': String(bytes.length)
      },
      body: bytes
    })
  } catch {
    throw new Error('Could not reach YouTube to set the thumbnail.')
  }
  if (response.status === 401) throw reconnectError('unauthorized')
  if (!response.ok) throw apiError(response.status, await response.text(), 'Thumbnail upload')
}

export async function addToPlaylist({ accessToken, playlistId, youtubeVideoId }) {
  let response
  try {
    response = await fetch(`${API_URL}/playlistItems?part=snippet`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        snippet: {
          playlistId,
          resourceId: { kind: 'youtube#video', videoId: youtubeVideoId }
        }
      })
    })
  } catch {
    throw new Error('Could not reach YouTube to add the video to the playlist.')
  }
  if (response.status === 401) throw reconnectError('unauthorized')
  if (!response.ok) throw apiError(response.status, await response.text(), 'Playlist add')
}
