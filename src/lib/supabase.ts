import { createClient } from '@supabase/supabase-js'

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

export const supabase = createClient(supabaseUrl, supabasePublishableKey)
