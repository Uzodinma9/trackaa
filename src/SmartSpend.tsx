import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import {
  constrainSmartSpendAllocations,
  formatLagosDate,
  getDiscretionarySpendByDate,
  getNextPaydayDate,
  generateSmartSpendPlan,
  recalculateSmartSpendAllocations,
  sumSmartSpendAllocations,
  transactionLagosDate,
  type SmartSpendReservation,
  type SmartSpendTransaction,
} from './smartSpendModel'
import { supabase } from './lib/supabase'
import { trackEvent } from './analytics'

type SmartSpendProps = {
  session: Session
  safeToSpend: number | null
  transactions: SmartSpendTransaction[]
  transactionError: string
  budgets: { categoryId: string; amount: number }[]
  budgetMonth: string
  reservations: SmartSpendReservation[]
}

type StoredPreferences = {
  payday_day: number
  weekend_weight: number
  daily_allocations: Record<string, number>
  plan_start: string | null
  plan_end: string | null
  plan_start_balance: number | null
}

type StoredPreferenceRow = {
  payday_day: number
  weekend_weight: number
  daily_allocations: unknown
  plan_start: string | null
  plan_end: string | null
  plan_start_balance: number | string | null
}

const money = (amount: number) => new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
  maximumFractionDigits: 2,
}).format(amount)

function currentDateInLagos(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function previousDate(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

function parseAllocations(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const entries = Object.entries(value)
  const validEntries = entries.filter((entry): entry is [string, number] => {
    const [date, amount] = entry
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && typeof amount === 'number' && Number.isFinite(amount) && amount >= 0
  })
  return Object.fromEntries(validEntries)
}

function isValidPreferences(row: StoredPreferenceRow): boolean {
  const payday = Number(row.payday_day)
  const weekendWeight = Number(row.weekend_weight)
  const startingBalance = row.plan_start_balance === null ? null : Number(row.plan_start_balance)
  return Number.isInteger(payday) && payday >= 1 && payday <= 31
    && Number.isFinite(weekendWeight) && weekendWeight >= 1 && weekendWeight <= 2
    && (startingBalance === null || (Number.isFinite(startingBalance) && startingBalance >= 0))
}

function dayName(value: string): string {
  return new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', weekday: 'long' })
    .format(new Date(`${value}T12:00:00+01:00`))
}

function ordinal(day: number): string {
  const lastTwoDigits = day % 100
  if (lastTwoDigits >= 11 && lastTwoDigits <= 13) return `${day}th`
  if (day % 10 === 1) return `${day}st`
  if (day % 10 === 2) return `${day}nd`
  if (day % 10 === 3) return `${day}rd`
  return `${day}th`
}

export function SmartSpend({
  session,
  safeToSpend,
  transactions,
  transactionError,
  budgets,
  budgetMonth,
  reservations,
}: SmartSpendProps) {
  const [today, setToday] = useState(currentDateInLagos)
  const [preferences, setPreferences] = useState<StoredPreferences>({
    payday_day: 1,
    weekend_weight: 1.35,
    daily_allocations: {},
    plan_start: null,
    plan_end: null,
    plan_start_balance: null,
  })
  const [preferencesLoaded, setPreferencesLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [planGenerated, setPlanGenerated] = useState(false)
  const [planAccepted, setPlanAccepted] = useState(false)
  const [manualAllocations, setManualAllocations] = useState<Record<string, number> | null>(null)
  const [allocationError, setAllocationError] = useState('')
  const [showCalculationExplainer, setShowCalculationExplainer] = useState(false)
  const payday = useMemo(() => getNextPaydayDate(today, preferences.payday_day), [preferences.payday_day, today])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const currentDate = currentDateInLagos()
      setToday((previous) => previous === currentDate ? previous : currentDate)
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const loadPreferences = useCallback(async () => {
    setLoading(true)
    setError('')
    const { data, error: loadError } = await supabase
      .from('smart_spend_preferences')
      .select('payday_day,weekend_weight,daily_allocations,plan_start,plan_end,plan_start_balance')
      .eq('user_id', session.user.id)
      .maybeSingle()
    if (loadError) {
      setError(`Could not load Smart Spend preferences: ${loadError.message}`)
      setPreferencesLoaded(true)
      setLoading(false)
      return
    }

    if (data) {
      const row = data as StoredPreferenceRow
      if (!isValidPreferences(row)) {
        setError('Smart Spend preferences contain invalid values. Please refresh and try again.')
        setPreferencesLoaded(true)
        setLoading(false)
        return
      }
      const loaded: StoredPreferences = {
        payday_day: Number(row.payday_day),
        weekend_weight: Number(row.weekend_weight),
        daily_allocations: parseAllocations(row.daily_allocations),
        plan_start: row.plan_start,
        plan_end: row.plan_end,
        plan_start_balance: row.plan_start_balance === null ? null : Number(row.plan_start_balance),
      }
      setPreferences(loaded)
      const currentPayday = getNextPaydayDate(currentDateInLagos(), loaded.payday_day)
      const hasCurrentPlan = loaded.plan_end === currentPayday
        && Object.keys(loaded.daily_allocations).some((date) => date >= currentDateInLagos() && date < currentPayday)
      setPlanGenerated(hasCurrentPlan)
      setPlanAccepted(hasCurrentPlan)
      setManualAllocations(hasCurrentPlan ? loaded.daily_allocations : null)
    } else {
      setPlanGenerated(false)
      setPlanAccepted(false)
      setManualAllocations(null)
    }
    setPreferencesLoaded(true)
    setLoading(false)
  }, [session.user.id])

  useEffect(() => {
    let active = true
    const timeout = window.setTimeout(() => {
      if (!active) return
      setError('Loading preferences timed out. You can continue with the default plan settings.')
      setPreferencesLoaded(true)
      setLoading(false)
    }, 8000)
    const timer = window.setTimeout(() => {
      void loadPreferences().catch((loadError: unknown) => {
        if (!active) return
        setError(loadError instanceof Error ? loadError.message : 'Could not load Smart Spend preferences.')
        setPreferencesLoaded(true)
        setLoading(false)
      }).finally(() => window.clearTimeout(timeout))
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
      window.clearTimeout(timeout)
    }
  }, [loadPreferences])

  const generatedPlan = useMemo(() => {
    return generateSmartSpendPlan(
      Math.max(safeToSpend ?? 0, 0),
      today,
      preferences.payday_day,
      preferences.weekend_weight,
      transactions,
      reservations,
    )
  }, [preferences.payday_day, preferences.weekend_weight, reservations, safeToSpend, today, transactions])

  const discretionarySpendByDate = useMemo(
    () => getDiscretionarySpendByDate(transactions, budgets, budgetMonth),
    [budgetMonth, budgets, transactions],
  )

  const dailyAllocations = useMemo(() => {
    if (!planGenerated || !generatedPlan) return null
    const dates = generatedPlan.days.map((day) => day.date)
    const proposed: Record<string, number> = manualAllocations
      ? Object.fromEntries(dates.map((date) => [date, manualAllocations[date] ?? 0]))
      : Object.fromEntries(generatedPlan.days.map((day) => [day.date, day.allocation]))
    if (planAccepted) {
      return recalculateSmartSpendAllocations(
        dates,
        proposed,
        discretionarySpendByDate,
        generatedPlan.days.map((day) => day.weight),
        Math.max(safeToSpend ?? 0, 0),
        today,
        preferences.plan_start,
      )
    }
    return constrainSmartSpendAllocations(dates, proposed, Math.max(safeToSpend ?? 0, 0))
  }, [
    discretionarySpendByDate,
    generatedPlan,
    manualAllocations,
    planAccepted,
    planGenerated,
    preferences.plan_start,
    safeToSpend,
    today,
  ])

  const displayDays = useMemo(() => {
    if (!generatedPlan || !dailyAllocations) return []
    return generatedPlan.days.map((day) => ({
      ...day,
      allocation: dailyAllocations.allocations[day.date] ?? 0,
    }))
  }, [dailyAllocations, generatedPlan])

  const allocatedTotal = dailyAllocations ? sumSmartSpendAllocations(dailyAllocations.allocations) : 0
  const unallocatedBalance = Math.max((safeToSpend ?? 0) - allocatedTotal, 0)
  const weeklyAllocation = displayDays.slice(0, 7).reduce((total, day) => total + day.allocation, 0)
  const dailyRecommendation = displayDays[0]?.allocation ?? 0
  const yesterday = previousDate(today)
  const yesterdayExpenses = discretionarySpendByDate[yesterday] ?? 0
  const yesterdayRecommendation = preferences.daily_allocations[yesterday]
  const overspentYesterday = planAccepted
    && typeof yesterdayRecommendation === 'number'
    && yesterdayExpenses > yesterdayRecommendation
  const recentSpend = transactions
    .filter((transaction) => transaction.direction === 'expense')
    .filter((transaction) => {
      const date = transactionLagosDate(transaction.occurredAt)
      const daysAgo = Math.floor((Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${date}T00:00:00.000Z`)) / 86_400_000)
      return daysAgo >= 0 && daysAgo < 7
    })
    .reduce((total, transaction) => total + transaction.amount, 0)
  const progressPercent = planAccepted && preferences.plan_start_balance && preferences.plan_start_balance > 0
    ? Math.max(Math.min(
      ((preferences.plan_start_balance - Math.max(safeToSpend ?? 0, 0)) / preferences.plan_start_balance) * 100,
      100,
    ), 0)
    : 0

  const savePreferences = useCallback(async (next: StoredPreferences, successMessage?: string) => {
    setSaving(true)
    setError('')
    setNotice('')
    const { error: saveError } = await supabase.from('smart_spend_preferences').upsert({
      user_id: session.user.id,
      payday_day: next.payday_day,
      weekend_weight: next.weekend_weight,
      daily_allocations: next.daily_allocations,
      plan_start: next.plan_start,
      plan_end: next.plan_end,
      plan_start_balance: next.plan_start_balance,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    if (saveError) {
      setError(`Could not save Smart Spend preferences: ${saveError.message}`)
      setSaving(false)
      return false
    }
    setPreferences(next)
    setPreferencesLoaded(true)
    if (successMessage) setNotice(successMessage)
    setSaving(false)
    return true
  }, [session.user.id])

  function generatePlan() {
    if (!generatedPlan) return
    setManualAllocations(Object.fromEntries(generatedPlan.days.map((day) => [day.date, day.allocation])))
    setPlanGenerated(true)
    setPlanAccepted(false)
    setAllocationError('')
    setNotice('')
  }

  function updateAllocation(date: string, value: string) {
    const amount = value === '' ? 0 : Number(value)
    if (!Number.isFinite(amount) || amount < 0) {
      setAllocationError('Enter an allocation of zero or more.')
      return
    }
    const updated = {
      ...(manualAllocations ?? {}),
      [date]: Math.round(amount * 100) / 100,
    }
    const currentDates = generatedPlan?.days.map((day) => day.date) ?? []
    const validAllocations = Object.fromEntries(currentDates.map((day) => [day, updated[day] ?? 0]))
    if (sumSmartSpendAllocations(validAllocations) > Math.max(safeToSpend ?? 0, 0)) {
      setAllocationError('Daily allocations cannot exceed your current Safe to Spend balance.')
      return
    }
    setManualAllocations(updated)
    setAllocationError('')
    setPlanAccepted(false)
    setNotice('')
  }

  async function updateSetting(field: 'payday_day' | 'weekend_weight', value: number) {
    if (!Number.isFinite(value)) return
    const next: StoredPreferences = {
      ...preferences,
      [field]: value,
      daily_allocations: {},
      plan_start: null,
      plan_end: null,
      plan_start_balance: null,
    }
    const saved = await savePreferences(next, 'Your spending preferences are saved. Generate a fresh plan to apply the change.')
    if (saved) {
      setPlanGenerated(false)
      setPlanAccepted(false)
      setManualAllocations(null)
    }
  }

  async function acceptPlan() {
    if (!generatedPlan || !dailyAllocations || safeToSpend === null) return
    const next: StoredPreferences = {
      ...preferences,
      daily_allocations: dailyAllocations.allocations,
      plan_start: today,
      plan_end: generatedPlan.payday,
      plan_start_balance: safeToSpend,
    }
    const saved = await savePreferences(next, 'Your Smart Spend plan is saved for this pay cycle.')
    if (saved) {
      setManualAllocations(dailyAllocations.allocations)
      setPlanAccepted(true)
      setPlanGenerated(true)
      trackEvent('smart_spend_accepted')
    }
  }

  const startNewPayCycle = useCallback(async () => {
    const next: StoredPreferences = {
      ...preferences,
      daily_allocations: {},
      plan_start: null,
      plan_end: null,
      plan_start_balance: null,
    }
    const saved = await savePreferences(next)
    if (saved) {
      setPlanGenerated(false)
      setPlanAccepted(false)
      setManualAllocations(null)
      setNotice('Payday reached. Your previous plan is closed; generate a new plan for this cycle.')
    }
  }, [preferences, savePreferences])

  useEffect(() => {
    if (!preferencesLoaded || loading || !preferences.plan_end || preferences.plan_end === payday) return
    const timer = window.setTimeout(() => void startNewPayCycle(), 0)
    return () => window.clearTimeout(timer)
  }, [loading, payday, preferences.plan_end, preferencesLoaded, startNewPayCycle])

  const assistantMessage = useMemo(() => {
    if (safeToSpend === null) return 'Add income and complete your financial setup to see a personalized spending plan.'
    if (safeToSpend <= 0) return 'There is no positive Safe to Spend balance right now. Review your income, budgets, expenses, and commitments before planning discretionary spending.'
    if (overspentYesterday) {
      return `You recorded ${money(yesterdayExpenses - yesterdayRecommendation)} more than yesterday’s recommendation. Your remaining Safe to Spend balance is ${money(safeToSpend)} across ${generatedPlan?.daysUntilPayday ?? 0} days, so future recommendations are adjusted to that balance.`
    }
    if (!generatedPlan) return 'Your Safe to Spend balance is ready. Generate a plan to spread it across the remaining days until payday.'
    const weekendText = preferences.weekend_weight > 1.5
      ? 'extra flexibility on weekends'
      : preferences.weekend_weight > 1
        ? 'a little more flexibility on weekends'
        : 'a balanced weekday and weekend allowance'
    if (safeToSpend / generatedPlan.daysUntilPayday < 5000) {
      return `You have ${money(safeToSpend)} for the next ${generatedPlan.daysUntilPayday} days. Aim for about ${money(safeToSpend / generatedPlan.daysUntilPayday)} per day; the plan protects your balance through payday.`
    }
    return `You have ${money(safeToSpend)} for the next ${generatedPlan.daysUntilPayday} days. I’ve allowed ${weekendText}${generatedPlan.usedHistoricalPattern ? ' using your recent spending pattern' : ' using sensible weekday and weekend defaults'}.`
  }, [generatedPlan, overspentYesterday, preferences.weekend_weight, safeToSpend, yesterdayExpenses, yesterdayRecommendation])

  return (
    <section className="panel smart-spend-panel" id="smart-spend" aria-labelledby="smart-spend-title">
      <div className="panel-heading smart-spend-heading">
        <div>
          <p className="section-kicker">PLAN YOUR NEXT PAY CYCLE</p>
          <h2 id="smart-spend-title">Tracka Smart Spend</h2>
        </div>
        <button className="smart-spend-explainer-button" type="button" onClick={() => setShowCalculationExplainer(true)}>
          How this is calculated
        </button>
      </div>

      {loading ? (
        <p className="smart-spend-status" aria-live="polite">Loading your spending preferences…</p>
      ) : error && !preferencesLoaded ? (
        <p className="smart-spend-error" role="alert">{error}</p>
      ) : (
        <>
          <div className="smart-spend-controls">
            <label>
              Next payday
              <span>
                <select
                  aria-label="Payday day of month"
                  value={preferences.payday_day}
                  onChange={(event) => void updateSetting('payday_day', Number(event.target.value))}
                  disabled={saving}
                >
                  {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => (
                    <option key={day} value={day}>{ordinal(day)} of each month</option>
                  ))}
                </select>
              </span>
            </label>
            <label>
              Weekend flexibility
              <span>
                <select
                  aria-label="Weekend spending preference"
                  value={preferences.weekend_weight}
                  onChange={(event) => void updateSetting('weekend_weight', Number(event.target.value))}
                  disabled={saving}
                >
                  <option value="1">Balanced</option>
                  <option value="1.25">A little more</option>
                  <option value="1.35">Recommended</option>
                  <option value="1.5">More flexibility</option>
                  <option value="1.75">High flexibility</option>
                  <option value="2">Maximum flexibility</option>
                </select>
              </span>
            </label>
            <p>Next salary date: <strong>{formatLagosDate(payday, { year: 'numeric' })}</strong></p>
          </div>

          <div className="smart-spend-metrics">
            <div className="smart-spend-balance">
              <span>Safe to Spend now</span>
              <strong>{safeToSpend === null ? '—' : money(safeToSpend)}</strong>
            </div>
            <div><span>Days until payday</span><strong>{generatedPlan?.daysUntilPayday ?? '—'}</strong></div>
            <div><span>Today’s recommended limit</span><strong>{planGenerated ? money(dailyRecommendation) : 'Generate a plan'}</strong></div>
            <div><span>Recorded spend · last 7 days</span><strong>{money(recentSpend)}</strong></div>
          </div>

          <div className="smart-spend-assistant" role="status" aria-live="polite">
            <span className="smart-spend-assistant-mark" aria-hidden="true">✦</span>
            <div><strong>Your spending guide</strong><p>{assistantMessage}</p></div>
          </div>

          {overspentYesterday && (
            <p className="smart-spend-warning" role="alert">
              Recorded expenses yesterday were {money(yesterdayExpenses - yesterdayRecommendation)} above the saved daily recommendation. Future recommendations use your current available balance.
            </p>
          )}
          {transactionError && (
            <p className="smart-spend-warning" role="status">
              Historical spending could not be loaded ({transactionError}). Default weekday and weekend weights are being used.
            </p>
          )}
          {dailyAllocations?.wasReduced && (
            <p className="smart-spend-warning" role="status">
              Your available balance changed. Future allocations have been reduced proportionally and still fit within your current Safe to Spend balance.
            </p>
          )}
          {error && <p className="smart-spend-error" role="alert">{error}</p>}
          {notice && <p className="smart-spend-notice" role="status">{notice}</p>}

          {safeToSpend !== null && safeToSpend > 0 && (
            <div className="smart-spend-actions">
              {!planGenerated ? (
                <button className="button button-primary" type="button" onClick={generatePlan} disabled={saving || !generatedPlan}>
                  Generate spending plan
                </button>
              ) : (
                <>
                  <button className="button button-primary" type="button" onClick={() => void acceptPlan()} disabled={saving || !dailyAllocations}>
                    {saving ? 'Saving plan…' : planAccepted ? 'Save plan changes' : 'Accept plan'}
                  </button>
                  <button className="button button-secondary" type="button" onClick={generatePlan} disabled={saving}>
                    Regenerate
                  </button>
                </>
              )}
            </div>
          )}

          {planGenerated && generatedPlan && dailyAllocations && (
            <>
              {planAccepted && preferences.plan_start_balance !== null && preferences.plan_start_balance > 0 && (
                <div className="smart-spend-progress">
                  <div><span>Safe balance used since accepting this plan</span><strong>{progressPercent.toFixed(0)}%</strong></div>
                  <div className="smart-spend-progress-track" role="progressbar" aria-label="Safe balance used" aria-valuenow={Math.round(progressPercent)} aria-valuemin={0} aria-valuemax={100}>
                    <span style={{ width: `${progressPercent}%` }} />
                  </div>
                </div>
              )}

              <div className="smart-spend-allocation-summary">
                <div><span>Weekly allocation</span><strong>{money(weeklyAllocation)}</strong></div>
                <div><span>Allocated through payday</span><strong>{money(allocatedTotal)}</strong></div>
                <div><span>Not yet allocated</span><strong>{money(unallocatedBalance)}</strong></div>
                <div><span>Remaining Safe to Spend</span><strong>{money(safeToSpend ?? 0)}</strong></div>
              </div>

              {allocationError && <p className="smart-spend-error" role="alert">{allocationError}</p>}
              <div className="smart-spend-day-list">
                {displayDays.map((day) => {
                  const spent = discretionarySpendByDate[day.date] ?? 0
                  return (
                    <article className="smart-spend-day" key={day.date}>
                      <div className="smart-spend-day-date">
                        <strong>{dayName(day.date)}</strong>
                        <span>{formatLagosDate(day.date, { year: 'numeric' })} · {day.category}</span>
                      </div>
                      <div className="smart-spend-day-actual">
                        <span>Unbudgeted and over-budget spend</span><strong>{money(spent)}</strong>
                      </div>
                      <label className="smart-spend-day-limit">
                        <span>Recommended limit</span>
                        <span className="smart-spend-day-input">
                          <span>₦</span>
                          <input
                            type="number"
                            aria-label={`${dayName(day.date)} ${formatLagosDate(day.date)} recommended spending allocation`}
                            min="0"
                            max={safeToSpend ?? 0}
                            step="0.01"
                            value={day.allocation}
                            onChange={(event) => updateAllocation(day.date, event.target.value)}
                            disabled={saving}
                          />
                        </span>
                      </label>
                    </article>
                  )
                })}
              </div>
              <p className="smart-spend-rollover-note">
                Unused money stays in your Safe to Spend balance and is carried into future days when recommendations recalculate. An overspend reduces future allocations; it never creates extra money.
              </p>
            </>
          )}

          {safeToSpend !== null && safeToSpend <= 0 && (
            <p className="smart-spend-empty">A plan is available once your Safe to Spend balance is positive.</p>
          )}
        </>
      )}
      {showCalculationExplainer && (
        <div className="quick-add-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowCalculationExplainer(false)
        }}>
          <section className="quick-add-sheet smart-spend-explainer-sheet" role="dialog" aria-modal="true" aria-labelledby="calculation-explainer-title">
            <div className="quick-add-grabber" aria-hidden="true" />
            <div className="quick-add-heading">
              <div><p className="section-kicker">PLAIN LANGUAGE</p><h2 id="calculation-explainer-title">How your plan is calculated</h2></div>
              <button className="icon-button close-button" type="button" aria-label="Close explanation" onClick={() => setShowCalculationExplainer(false)}>×</button>
            </div>
            <ol className="smart-spend-explainer-list">
              <li><strong>We start with what is safe.</strong><span>Your available money is reduced by unspent monthly budgets and outstanding commitments.</span></li>
              <li><strong>We count the days.</strong><span>The available balance is spread from today until your next payday.</span></li>
              <li><strong>Weekends get a little flexibility.</strong><span>Saturdays and Sundays receive more or less depending on your preference.</span></li>
              <li><strong>Your spending pattern can guide it.</strong><span>If there is enough history, ordinary weekdays and weekends reflect recent habits. Otherwise, sensible defaults are used.</span></li>
              <li><strong>Money never appears from nowhere.</strong><span>Unspent amounts roll forward, overspending reduces future room, and the total stays within Safe-to-Spend.</span></li>
            </ol>
          </section>
        </div>
      )}
    </section>
  )
}
