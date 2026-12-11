export type ReminderState = {
  dismissedReminderDate: string | null
  installPromptDismissedAt: number | null
  firstTransactionLogged: boolean
}

export function reminderStateKey(userId: string): string {
  return `trackaa-reminders:${userId}`
}

export function loadReminderState(userId: string): ReminderState {
  const fallback: ReminderState = {
    dismissedReminderDate: null,
    installPromptDismissedAt: null,
    firstTransactionLogged: false,
  }
  try {
    const parsed = JSON.parse(window.localStorage.getItem(reminderStateKey(userId)) ?? '{}') as Partial<ReminderState>
    return {
      dismissedReminderDate: typeof parsed.dismissedReminderDate === 'string' ? parsed.dismissedReminderDate : null,
      installPromptDismissedAt: typeof parsed.installPromptDismissedAt === 'number' ? parsed.installPromptDismissedAt : null,
      firstTransactionLogged: parsed.firstTransactionLogged === true,
    }
  } catch {
    return fallback
  }
}

export function saveReminderState(userId: string, state: ReminderState): void {
  try {
    window.localStorage.setItem(reminderStateKey(userId), JSON.stringify(state))
  } catch {
    // Reminder persistence is optional.
  }
}

export function shouldShowInstallPrompt(
  state: ReminderState,
  now = Date.now(),
  cooldownMs = 7 * 24 * 60 * 60 * 1000,
): boolean {
  if (!state.firstTransactionLogged) return false
  if (!state.installPromptDismissedAt) return true
  return now - state.installPromptDismissedAt >= cooldownMs
}
