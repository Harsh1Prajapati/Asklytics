/** Small helpers for keeping the user's work after a page refresh. */

const DB = 'asklytics'
const STORE = 'files'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  try {
    const db = await openDb()
    return await new Promise<T>((resolve, reject) => {
      const request = action(db.transaction(STORE, mode).objectStore(STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } catch {
    return null // Private windows may block storage; the app still works without it.
  }
}

/** Uploaded sheets can be larger than localStorage allows, so they live in IndexedDB. */
export const savedFile = {
  read: <T>() => run<T>('readonly', (s) => s.get('current') as IDBRequest<T>),
  write: (value: unknown) => run('readwrite', (s) => s.put(value, 'current')),
  clear: () => run('readwrite', (s) => s.delete('current')),
}

export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage is full or blocked: keep working from memory.
  }
}

export const CHAT_KEY = 'asklytics_chat_v3'
export const HISTORY_KEY = 'asklytics_history_v3'
