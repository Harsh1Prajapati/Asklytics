import type { EnhancedAskResponse } from '../app/types/data'

const _rawBase = import.meta.env.VITE_API_BASE
const API_BASE = (
  typeof _rawBase === 'string' && _rawBase.trim() !== ''
    ? _rawBase.trim()
    : 'http://localhost:8000'
).replace(/\/+$/, '')
const REQUEST_TIMEOUT_MS = 45_000
const UPLOAD_TIMEOUT_MS = 180_000
/** Free hosting stops the server when it is idle; starting it again can take over a minute. */
const WAKE_LIMIT_MS = 150_000
const AWAKE_FOR_MS = 10 * 60_000

/** Thrown for non-OK API responses; use `status === 401` for expired/invalid auth. */
export class HttpApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'HttpApiError'
  }
}

/** The API could not be reached at all (server stopped, unavailable, or network interrupted). */
export class ApiConnectionError extends Error {
  constructor(message = 'Cannot reach the Asklytics API.') {
    super(message)
    this.name = 'ApiConnectionError'
  }
}

async function fetchWithTimeout(path: string, init: RequestInit, timeout: number): Promise<Response> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeout)
  try {
    return await fetch(`${API_BASE}${path}`, { ...init, signal: controller.signal })
  } finally {
    window.clearTimeout(timer)
  }
}

let awakeUntil = 0
let waking: Promise<void> | null = null

/** Fired on `window` with `detail: true` while the server is starting, then `false`. */
export const SERVER_STARTING_EVENT = 'asklytics:server-starting'

let waitedFor = false

/**
 * Waits until the server answers. Pages call it early, quietly, so it is ready when it is needed.
 * Visitors see a notice only when something they asked for is waiting.
 */
export function wakeServer(quiet = false): Promise<void> {
  if (Date.now() < awakeUntil) return Promise.resolve()
  if (!quiet) waitedFor = true
  waking ??= (async () => {
    const announce = (starting: boolean) =>
      window.dispatchEvent(new CustomEvent(SERVER_STARTING_EVENT, { detail: starting }))
    const slow = window.setInterval(() => waitedFor && announce(true), 3_000)
    const deadline = Date.now() + WAKE_LIMIT_MS
    try {
      while (Date.now() < deadline) {
        try {
          const res = await fetchWithTimeout('/api/v1/health', {}, 60_000)
          if (res.ok) {
            awakeUntil = Date.now() + AWAKE_FOR_MS
            return
          }
        } catch {
          // Still starting: try again.
        }
        await new Promise((resolve) => window.setTimeout(resolve, 2_000))
      }
      throw new ApiConnectionError('The server is not responding right now. Please try again in a few minutes.')
    } finally {
      window.clearInterval(slow)
      waitedFor = false
      announce(false)
      waking = null
    }
  })()
  return waking
}

async function apiFetch(path: string, init: RequestInit, timeout = REQUEST_TIMEOUT_MS): Promise<Response> {
  await wakeServer()
  try {
    const res = await fetchWithTimeout(path, init, timeout)
    awakeUntil = Date.now() + AWAKE_FOR_MS
    return res
  } catch (error) {
    awakeUntil = 0
    throw new ApiConnectionError(
      error instanceof DOMException && error.name === 'AbortError'
        ? 'This is taking longer than expected. Please try again.'
        : 'Could not reach the server. Check your internet connection and try again.',
    )
  }
}

function parseErrorDetail(text: string): string {
  try {
    const j = JSON.parse(text) as { detail?: unknown }
    const d = j.detail
    if (typeof d === 'string') return d
    if (Array.isArray(d))
      return d.map((x: { msg?: string }) => x.msg ?? JSON.stringify(x)).join('; ')
  } catch {
    /* ignore */
  }
  return text.trim() || 'Request failed'
}

async function throwIfNotOk(res: Response): Promise<void> {
  if (res.ok) return
  const text = await res.text()
  const msg = parseErrorDetail(text)
  throw new HttpApiError(msg, res.status)
}

export type RegisterPayload = {
  company_email: string
  username: string
  password: string
  full_name?: string
}

export async function register(payload: RegisterPayload) {
  const res = await apiFetch('/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  await throwIfNotOk(res)
  return res.json() as Promise<{ message: string; email: string; username: string }>
}

export async function login(email_or_username: string, password: string) {
  const res = await apiFetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email_or_username, password }),
  })
  await throwIfNotOk(res)
  return res.json() as Promise<{ access_token: string; token_type: string }>
}

export type IngestResult = {
  company: string
  source_file: string
  currency: string | null
  rows: Array<{ year: number; metric: string; value: number; raw: string; page: number }>
}

/** Sends a PDF or picture of a statement; the server reads the yearly figures in it. */
export async function ingestStatement(kind: 'pdf' | 'image', company: string, file: File, token: string) {
  const form = new FormData()
  form.append('company', company)
  form.append('file', file)
  const res = await apiFetch(
    `/api/v1/ingest/${kind}`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form },
    UPLOAD_TIMEOUT_MS,
  )
  await throwIfNotOk(res)
  return res.json() as Promise<IngestResult>
}

export async function ask(question: string, token: string, sourceFile?: string) {
  const res = await apiFetch('/api/v1/ask', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ question, context: sourceFile ? { source_file: sourceFile } : null }),
  })
  await throwIfNotOk(res)
  return res.json() as Promise<EnhancedAskResponse>
}

export type Profile = { email: string; username: string; full_name: string | null; is_demo: boolean }

export async function getProfile(token: string) {
  const res = await apiFetch('/api/v1/auth/me', { headers: { Authorization: `Bearer ${token}` } })
  await throwIfNotOk(res)
  return res.json() as Promise<Profile>
}

export async function updateProfile(token: string, full_name: string) {
  const res = await apiFetch('/api/v1/auth/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ full_name }),
  })
  await throwIfNotOk(res)
  return res.json() as Promise<Profile>
}

export async function changePassword(token: string, current_password: string, new_password: string) {
  const res = await apiFetch('/api/v1/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ current_password, new_password }),
  })
  await throwIfNotOk(res)
}
