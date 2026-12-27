// AI script generation: REST calls for Gemini and OpenAI-compatible APIs,
// and a non-interactive CLI agent runner. Keys are never logged.
import { spawn } from 'node:child_process'

const CLI_TIMEOUT_MS = 180000
const MAX_OUTPUT = 1024 * 1024
const running = new Map()

function languageName(code) {
  const names = {
    en: 'English',
    bn: 'Bangla (Bengali)',
    hi: 'Hindi',
    ur: 'Urdu',
    es: 'Spanish',
    ar: 'Arabic',
    fr: 'French',
    de: 'German',
    pt: 'Portuguese',
    id: 'Indonesian'
  }
  return names[code] ?? code ?? 'English'
}

/** Hidden system prompt for script generation. */
export function buildSystemPrompt(channel) {
  const style = (channel?.aiStylePrompt || '').trim()
  return [
    'You are a scriptwriter for short videos.',
    'Write a spoken-style reading script that the presenter reads aloud on a teleprompter.',
    `Language: ${languageName(channel?.language)}. Write the whole script in this language.`,
    'Tone: natural, friendly, conversational, like one person talking to the camera.',
    'Target length: about 150 to 220 words (roughly 60 to 90 seconds), unless the extra instructions say more or less.',
    'Hook: start with a strong hook in the first one or two lines that makes the viewer keep watching.',
    'Call to action: end with one clear call to action, such as subscribe, comment or follow.',
    'Rules: short sentences. Plain words. No stage directions, no scene notes, no markdown, no headings, no emojis, no bullet lists.',
    'Output only the script text.',
    style ? `Channel style: ${style}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

export function buildUserPrompt({ video, idea, instructions }) {
  const lines = []
  if (video?.title) lines.push(`Video title: ${video.title}`)
  if (video?.notes?.trim()) lines.push(`Notes: ${video.notes.trim()}`)
  lines.push(`Idea or topic: ${(idea || '').trim() || video?.title || 'General'}`)
  if (instructions?.trim()) lines.push(`Extra instructions: ${instructions.trim()}`)
  lines.push('Write the reading script now.')
  return lines.join('\n')
}

function cleanApiError(status, bodyText, label) {
  let message = ''
  try {
    const parsed = JSON.parse(bodyText)
    message = parsed?.error?.message ?? parsed?.message ?? ''
  } catch {
    message = ''
  }
  if (!message) message = bodyText?.slice(0, 300) || `HTTP ${status}`
  return new Error(`${label} request failed (${status}): ${message}`)
}

async function callGemini(provider, system, user) {
  const model = (provider.model || 'gemini-2.5-flash').replace(/^models\//, '')
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': provider.apiKey
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0.8 }
      })
    })
  } catch {
    throw new Error('Could not reach the Gemini API. Check your internet connection.')
  }
  const body = await response.text()
  if (!response.ok) throw cleanApiError(response.status, body, 'Gemini API')
  let parsed
  try {
    parsed = JSON.parse(body)
  } catch {
    throw new Error('Gemini API returned an unreadable answer.')
  }
  const text = (parsed?.candidates?.[0]?.content?.parts ?? [])
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('')
    .trim()
  if (!text) throw new Error('Gemini API returned an empty answer.')
  return text
}

async function callOpenAi(provider, system, user) {
  const base = (provider.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')
  let response
  try {
    response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {})
      },
      body: JSON.stringify({
        model: provider.model || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ],
        temperature: 0.8
      })
    })
  } catch {
    throw new Error('Could not reach the API server. Check the base URL and your internet connection.')
  }
  const body = await response.text()
  if (!response.ok) throw cleanApiError(response.status, body, 'AI API')
  let parsed
  try {
    parsed = JSON.parse(body)
  } catch {
    throw new Error('The AI API returned an unreadable answer.')
  }
  const content = parsed?.choices?.[0]?.message?.content
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((part) => part?.text ?? '').join('')
      : ''
  const cleaned = text.trim()
  if (!cleaned) throw new Error('The AI API returned an empty answer.')
  return cleaned
}

function quoteForShell(value) {
  // One line, wrapped in double quotes. Works for cmd.exe and POSIX shells.
  const flat = value.replace(/\r?\n/g, ' ').replace(/"/g, '\\"')
  return `"${flat}"`
}

function runCli(provider, prompt, requestId) {
  return new Promise((resolve, reject) => {
    if (!provider.command || !provider.command.includes('{prompt}')) {
      reject(new Error('The CLI command must contain {prompt}.'))
      return
    }
    const command = provider.command.replaceAll('{prompt}', quoteForShell(prompt))
    let child
    try {
      child = spawn(command, { shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      reject(new Error(`Could not start the CLI agent: ${error?.message ?? 'unknown error'}`))
      return
    }
    const entry = { child, cancelled: false, finished: false }
    running.set(requestId, entry)

    let stdout = ''
    let stderr = ''
    let size = 0
    const timer = setTimeout(() => {
      finish(new Error('The CLI agent took too long (180 seconds) and was stopped.'))
    }, CLI_TIMEOUT_MS)

    function stopChild() {
      if (!child.pid) return
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
        } else {
          child.kill('SIGKILL')
        }
      } catch {
        // The process may already be gone.
      }
    }

    function finish(error, text) {
      if (entry.finished) return
      entry.finished = true
      clearTimeout(timer)
      running.delete(requestId)
      if (error) reject(error)
      else resolve(text)
    }

    child.stdout.on('data', (chunk) => {
      if (size > MAX_OUTPUT) return
      stdout += String(chunk)
      size += chunk.length
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4000) stderr += String(chunk)
    })
    child.on('error', (error) => {
      finish(new Error(`Could not start the CLI agent: ${error?.message ?? 'unknown error'}`))
    })
    child.on('close', (code) => {
      if (entry.cancelled) {
        finish(new Error('Generation cancelled.'))
        return
      }
      if (code !== 0) {
        const detail = stderr.trim().slice(0, 600) || `exit code ${code}`
        finish(new Error(`The CLI agent failed: ${detail}`))
        return
      }
      const text = stdout.trim()
      if (!text) {
        const detail = stderr.trim().slice(0, 600)
        finish(new Error(detail ? `The CLI agent returned no text: ${detail}` : 'The CLI agent returned no text.'))
        return
      }
      finish(null, text)
    })

    entry.stop = stopChild
  })
}

export async function generateScript({ provider, system, user, requestId }) {
  if (!provider) throw new Error('Choose an AI provider first.')
  if (provider.type === 'gemini') {
    if (!provider.apiKey) throw new Error('This Gemini provider has no API key.')
    return callGemini(provider, system, user)
  }
  if (provider.type === 'openai') {
    if (!provider.baseUrl) throw new Error('This provider has no base URL.')
    return callOpenAi(provider, system, user)
  }
  if (provider.type === 'cli') {
    return runCli(provider, `${system}\n\n${user}`, requestId)
  }
  throw new Error('Unknown provider type.')
}

export function cancelGeneration(requestId) {
  const entry = running.get(requestId)
  if (!entry) return false
  entry.cancelled = true
  entry.stop?.()
  setTimeout(() => {
    if (!entry.finished) entry.finished = true
    running.delete(requestId)
  }, 2000)
  return true
}

export async function testProvider(provider) {
  if (provider.type === 'cli') {
    if (!provider.command || !provider.command.includes('{prompt}')) {
      return { ok: false, message: 'The command must contain {prompt}.' }
    }
    try {
      const text = await generateScript({
        provider,
        system: 'You are a connection test. Reply with one short word.',
        user: 'Reply with OK.',
        requestId: `test-${Date.now()}`
      })
      return { ok: true, message: `Connected: ${text.slice(0, 80)}` }
    } catch (error) {
      return { ok: false, message: error.message }
    }
  }
  try {
    const text = await generateScript({
      provider,
      system: 'You are a connection test. Reply with one short word.',
      user: 'Reply with OK.',
      requestId: `test-${Date.now()}`
    })
    return { ok: true, message: `Connected: ${text.slice(0, 80)}` }
  } catch (error) {
    return { ok: false, message: error.message }
  }
}
