import { createClient } from '@supabase/supabase-js'

const memoryStorage = new Map<string, string>()

const resilientStorage = {
  getItem(key: string): string | null {
    try {
      const value = window.localStorage.getItem(key)
      if (value !== null) {
        memoryStorage.set(key, value)
        return value
      }
    } catch {
      // Private browsing and embedded browsers may block localStorage.
    }
    return memoryStorage.get(key) ?? null
  },
  setItem(key: string, value: string): void {
    memoryStorage.set(key, value)
    try {
      window.localStorage.setItem(key, value)
    } catch {
      // Keep the session in memory when persistent storage is unavailable.
    }
  },
  removeItem(key: string): void {
    memoryStorage.delete(key)
    try {
      window.localStorage.removeItem(key)
    } catch {
      // The in-memory entry is still cleared.
    }
  },
}

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

if (!supabaseUrl) {
  throw new Error('Missing VITE_SUPABASE_URL. Add your Supabase Project URL to .env.local.')
}

const parsedSupabaseUrl = new URL(supabaseUrl)
if (parsedSupabaseUrl.pathname !== '/') {
  throw new Error(
    'VITE_SUPABASE_URL must be the project base URL (for example, https://your-project.supabase.co), without /rest/v1 or another API path.',
  )
}

if (!supabasePublishableKey) {
  throw new Error(
    'Missing VITE_SUPABASE_PUBLISHABLE_KEY. Add your Supabase Publishable key to .env.local.',
  )
}

export const supabase = createClient(supabaseUrl, supabasePublishableKey, {
  auth: {
    storage: resilientStorage,
  },
})
