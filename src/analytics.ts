type AnalyticsProperties = Record<string, string | number | boolean | null>

let initialized = false
let posthogKey = ''
let pendingUserId: string | null = null

function readPostHogKey(): string {
  if (!posthogKey) posthogKey = import.meta.env.VITE_POSTHOG_KEY?.trim() ?? ''
  return posthogKey
}

export function initializeAnalytics(userId?: string): void {
  try {
    const key = readPostHogKey()
    if (!key) return
    if (userId) pendingUserId = userId

    if (!initialized) {
      const script = document.createElement('script')
      script.async = true
      script.src = 'https://eu-assets.i.posthog.com/static/array.js'
      script.dataset.posthogKey = key
      script.onload = () => {
        try {
          const posthog = (window as Window & {
            posthog?: { init: (key: string, config: { api_host: string }) => void; identify: (id: string) => void }
          }).posthog
          posthog?.init(key, { api_host: 'https://eu.i.posthog.com' })
          if (pendingUserId) posthog?.identify(pendingUserId)
        } catch {
          // Analytics must never affect the finance experience.
        }
      }
      script.onerror = () => {
        initialized = false
      }
      document.head.appendChild(script)
      initialized = true
    }

    if (userId) {
      const posthog = (window as Window & {
        posthog?: { identify: (id: string) => void }
      }).posthog
      posthog?.identify(userId)
    }
  } catch {
    // Analytics must never affect the finance experience.
  }
}

export function trackEvent(eventName: string, properties: AnalyticsProperties = {}): void {
  try {
    if (!readPostHogKey()) return
    const posthog = (window as Window & {
      posthog?: { capture: (name: string, props: AnalyticsProperties) => void }
    }).posthog
    posthog?.capture(eventName, properties)
  } catch {
    // Analytics is optional and must fail silently.
  }
}
