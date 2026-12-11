import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import {
  buildUpcomingCommitmentReservations,
  buildOutstandingCommitmentReservations,
  calculateSafeToSpend,
  currentMonthStartInLagos,
  outstandingCommitmentAmount,
  sumMoney,
  type CommitmentReservation,
  type MonthlyBudgetSummary,
  type SafeToSpendCalculation,
} from './financials'
import { supabase } from './lib/supabase'

type CategoryOption = {
  id: string
  name: string
  category_type: 'expense' | 'savings'
  archived_at: string | null
}

type SafeToSpendValue = {
  tracked_money: number
  reserved_money: number
  safe_to_spend: number
}

type SafeToSpendProps = {
  session: Session
  refreshToken: number
  monthlyBudgetSummary: MonthlyBudgetSummary
  monthlyIncome: number
  monthlyExpenses: number
  monthlySavings: number
  monthlyDataReady: boolean
  monthlyError: string
  commitmentReservations: CommitmentReservation[]
  commitmentReservationsReady: boolean
  commitmentReservationsError: string
  onSafeToSpendChange: (summary: SafeToSpendCalculation | null) => void
  showBalance: boolean
  onToggleBalance: () => void
}

type Commitment = {
  id: string
  name: string
  amount: number
  frequency: 'once' | 'monthly'
  first_due_on: string
  ends_on: string | null
  category_id: string | null
  category_name: string
  status: 'active' | 'cancelled'
}

type CommitmentPeriod = {
  id: string
  commitment_id: string
  period_start: string
  due_on: string
  amount_due: number
  category_id: string | null
  category_name: string
  status: 'open' | 'cancelled'
}

type PaymentLink = {
  id: string
  commitment_period_id: string
  expense_id: string
  amount: number
  paid_at: string
  unlinked_at: string | null
  unlink_reason: string | null
}

type PeriodWaiver = {
  commitment_period_id: string
  amount_released: number
}

type ExpenseOption = {
  id: string
  description: string
  amount: number
  category_id: string | null
  created_at: string
}

type CommitmentEvent = {
  id: string
  commitment_id: string
  event_type: string
  created_at: string
  reason: string | null
}

type CommitmentsProps = {
  session: Session
  categories: CategoryOption[]
  onChange: () => void
  onReservationsChange: (reservations: CommitmentReservation[] | null) => void
  onPlanningReservationsChange: (reservations: CommitmentReservation[]) => void
  onReservationsError: (message: string) => void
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

function displayDate(value: string): string {
  return new Intl.DateTimeFormat('en-NG', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${value.slice(0, 10)}T12:00:00+01:00`))
}

export function SafeToSpendCard({
  session,
  refreshToken,
  monthlyBudgetSummary,
  monthlyIncome,
  monthlyExpenses,
  monthlySavings,
  monthlyDataReady,
  monthlyError,
  commitmentReservations,
  commitmentReservationsReady,
  commitmentReservationsError,
  onSafeToSpendChange,
  showBalance,
  onToggleBalance,
}: SafeToSpendProps) {
  const [setupAt, setSetupAt] = useState<string | null>(null)
  const [value, setValue] = useState<SafeToSpendValue | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [showAdjustment, setShowAdjustment] = useState(false)
  const [setupError, setSetupError] = useState('')
  const fallbackTrackedMoney = monthlyIncome - monthlyExpenses - monthlySavings
  const fallbackReservedMoney = sumMoney(commitmentReservations.map((reservation) => reservation.amount))
  const safeCalculation = useMemo(() => {
    if (loading || error || (!value && loading) || !monthlyDataReady || monthlyError || !commitmentReservationsReady || commitmentReservationsError) return null
    return calculateSafeToSpend(
      value?.tracked_money ?? fallbackTrackedMoney,
      value?.reserved_money ?? fallbackReservedMoney,
      monthlyBudgetSummary,
      commitmentReservations,
    )
  }, [
    commitmentReservations,
    commitmentReservationsReady,
    commitmentReservationsError,
    error,
    fallbackReservedMoney,
    fallbackTrackedMoney,
    loading,
    monthlyBudgetSummary,
    monthlyDataReady,
    monthlyError,
    value,
  ])

  useEffect(() => {
    onSafeToSpendChange(safeCalculation)
  }, [onSafeToSpendChange, safeCalculation])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    setValue(null)
    setSetupError('')
    const { data: setup, error: setupError } = await supabase
      .from('safe_to_spend_setups')
      .select('setup_at')
      .eq('user_id', session.user.id)
      .maybeSingle()
    if (setupError) {
      setError(setupError.message)
      setSetupError(setupError.message)
      setLoading(false)
      return
    }

    setError('')
    if (!setup) {
      setSetupAt(null)
      setValue(null)
      setSetupError('')
      setLoading(false)
      return
    }

    setSetupAt(setup.setup_at)
    setSetupError('')
    const { data, error: rpcError } = await supabase.rpc('get_safe_to_spend')
    if (rpcError) {
      setError(rpcError.message)
      setLoading(false)
      return
    }
    const result = Array.isArray(data) ? data[0] : data
    if (!result) {
      setError('Safe-to-Spend returned no balance. Please refresh and try again.')
      setLoading(false)
      return
    }
    const trackedMoney = Number(result.tracked_money)
    const reservedMoney = Number(result.reserved_money)
    const rpcSafeToSpend = Number(result.safe_to_spend)
    if (![trackedMoney, reservedMoney, rpcSafeToSpend].every(Number.isFinite)) {
      setError('Safe-to-Spend returned an invalid amount. Please refresh and try again.')
      setLoading(false)
      return
    }
    setValue({
      tracked_money: trackedMoney,
      reserved_money: reservedMoney,
      safe_to_spend: rpcSafeToSpend,
    })
    setLoading(false)
  }, [session.user.id])

  useEffect(() => {
    let active = true
    const timeout = window.setTimeout(() => {
      if (!active) return
      setError('Loading Safe-to-Spend timed out. You can continue using the dashboard.')
      setSetupError('Setup verification timed out.')
      setLoading(false)
    }, 8000)
    const timer = window.setTimeout(() => {
      void load().catch((loadError: unknown) => {
        if (!active) return
        const message = loadError instanceof Error ? loadError.message : 'Could not load Safe-to-Spend.'
        setError(message)
        setSetupError(message)
        setLoading(false)
      }).finally(() => window.clearTimeout(timeout))
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
      window.clearTimeout(timeout)
    }
  }, [load, refreshToken])

  async function saveSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const parsedAmount = Number(amount)
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      setError('Enter an available amount of zero or more.')
      return
    }
    setSaving(true)
    setError('')
    const { error: rpcError } = await supabase.rpc('create_safe_to_spend_setup', {
      p_opening_amount: parsedAmount,
    })
    if (rpcError) {
      setError(rpcError.message)
      setSaving(false)
      return
    }
    setAmount('')
    await load()
    setSaving(false)
  }

  async function adjustOpening(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const parsedAmount = Number(amount)
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || !reason.trim()) {
      setError('Enter a valid opening amount and a reason for the correction.')
      return
    }
    setSaving(true)
    setError('')
    const { error: rpcError } = await supabase.rpc('adjust_safe_to_spend_opening', {
      p_new_opening_amount: parsedAmount,
      p_reason: reason.trim(),
    })
    if (rpcError) {
      setError(rpcError.message)
      setSaving(false)
      return
    }
    setAmount('')
    setReason('')
    setShowAdjustment(false)
    await load()
    setSaving(false)
  }

  return (
    <section className="safe-to-spend-card" aria-labelledby="safe-to-spend-title">
      <div className="safe-to-spend-copy">
        <p className="section-kicker">YOUR MONEY, CLEARLY</p>
        <h2 id="safe-to-spend-title">Safe-to-Spend</h2>
        {monthlyError ? (
          <p className="safe-to-spend-status safe-to-spend-status-exceeded" role="alert">Financial summary unavailable: {monthlyError}</p>
        ) : !monthlyDataReady || loading ? (
          <p className="safe-to-spend-primary" aria-live="polite">Calculating…</p>
        ) : error ? (
          <p className="safe-to-spend-status safe-to-spend-status-exceeded" role="alert">Safe-to-Spend unavailable: {error}</p>
        ) : commitmentReservationsError ? (
          <p className="safe-to-spend-status safe-to-spend-status-exceeded" role="alert">
            Safe-to-Spend unavailable because commitments could not be loaded: {commitmentReservationsError}
          </p>
        ) : !commitmentReservationsReady ? (
          <p className="safe-to-spend-primary" aria-live="polite">Checking commitments…</p>
        ) : safeCalculation ? (
          <p className={`safe-to-spend-primary${safeCalculation.safeToSpend < 0 ? ' safe-to-spend-primary-negative' : ''}`}>
            {money(safeCalculation.safeToSpend)}
          </p>
        ) : (
          <p className="safe-to-spend-status safe-to-spend-status-exceeded" role="alert">
            Safe-to-Spend unavailable because commitment reservations could not be reconciled.
          </p>
        )}
        <p className="safe-to-spend-explanation">Your current salary and recorded income, less money still allocated to budgets and outstanding commitments. Spending already recorded against a budget is not subtracted twice.</p>
        {safeCalculation && safeCalculation.safeToSpend < 0 && (
          <p className="safe-to-spend-status safe-to-spend-status-exceeded" role="alert">
            You are over your tracked available money by {money(Math.abs(safeCalculation.safeToSpend))}.
          </p>
        )}
        {monthlyDataReady && monthlyBudgetSummary.lines.length === 0 && (
          <p className="safe-to-spend-status" role="status">No active monthly budgets are set. Any positive Safe-to-Spend is not allocated to category budgets.</p>
        )}
      </div>
      <div className="safe-to-spend-cash-view">
        <div className="safe-to-spend-cash-heading-row">
          <p className="safe-to-spend-cash-heading">AVAILABLE MONEY</p>
          <button className="icon-button balance-visibility" type="button" aria-label={showBalance ? 'Hide available tracked money' : 'Show available tracked money'} onClick={onToggleBalance}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6Z" /><circle cx="12" cy="12" r="2.5" /></svg>
          </button>
        </div>
        {loading ? (
          <p className="safe-to-spend-cash-loading" aria-live="polite">Loading tracked cash…</p>
        ) : value ? (
          <>
            <div className="safe-to-spend-metrics">
              <div><span>Available tracked money</span><strong>{showBalance ? money(value.tracked_money) : '₦ ••••••••'}</strong></div>
              <div><span>Unspent budget allocations</span><strong>{monthlyDataReady ? money(monthlyBudgetSummary.unspentAllocations) : '—'}</strong></div>
              <div><span>Commitments beyond budgets</span><strong>{safeCalculation ? money(safeCalculation.commitmentReserveOutsideBudgets) : '—'}</strong></div>
            </div>
            <p className="safe-to-spend-cash-note">Available tracked money starts with your opening balance (including corrections), then adds income and subtracts ordinary expenses and savings recorded since tracking began. Budgeted money and commitments are set aside before Safe-to-Spend is calculated.</p>
            <button className="safe-to-spend-adjust" type="button" onClick={() => { setError(''); setShowAdjustment((visible) => !visible) }}>
              Correct opening balance
            </button>
          </>
        ) : setupAt ? (
          <p className="safe-to-spend-cash-note" role="alert">
            {error ? `Could not load available tracked money: ${error}` : 'Available tracked money could not be calculated.'}
          </p>
        ) : (
          <>
            <p className="safe-to-spend-cash-note">{setupError ? 'The opening balance could not be checked. Safe-to-Spend is unavailable until this is resolved.' : `Income after this month’s recorded expenses and savings: ${money(fallbackTrackedMoney)}. You can optionally include money already available before you started tracking.`}</p>
            {!setupError && (
            <form className="safe-to-spend-form" onSubmit={saveSetup}>
              <label htmlFor="opening-balance">Available opening balance</label>
              <div className="safe-to-spend-input">
                <span>₦</span>
                <input id="opening-balance" type="number" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required />
              </div>
              <button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Add opening available balance'}</button>
            </form>
            )}
          </>
        )}
      </div>
      <div className="safe-to-spend-summary-grid">
        <div><span>Salary / income this month</span><strong>{monthlyDataReady ? money(monthlyIncome) : '—'}</strong></div>
        <div><span>Budgeted this month</span><strong>{monthlyDataReady ? money(monthlyBudgetSummary.totalBudget) : '—'}</strong></div>
        <div><span>Ordinary expenses this month</span><strong>{monthlyDataReady ? money(monthlyExpenses) : '—'}</strong></div>
        <div><span>Remaining budget</span><strong>{monthlyDataReady ? money(monthlyBudgetSummary.totalRemaining) : '—'}</strong></div>
        <div><span>Savings contributions this month</span><strong>{monthlyDataReady ? money(monthlySavings) : '—'}</strong></div>
      </div>
      {showAdjustment && (
        <form className="safe-adjustment-form" onSubmit={adjustOpening}>
          <label htmlFor="corrected-opening">Correct opening available amount</label>
          <input id="corrected-opening" type="number" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required />
          <label htmlFor="opening-reason">Reason for correction</label>
          <input id="opening-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} required />
          <div className="commitment-actions">
            <button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save correction'}</button>
            <button className="button button-secondary" type="button" onClick={() => { setShowAdjustment(false); setAmount(''); setReason('') }}>Cancel</button>
          </div>
        </form>
      )}
      {error && <p className="commitment-error" role="alert">{error}</p>}
      {setupAt && <span className="safe-to-spend-since">Cash tracking since {displayDate(setupAt)}</span>}
    </section>
  )
}

export function CommitmentsSection({
  session,
  categories,
  onChange,
  onReservationsChange,
  onPlanningReservationsChange,
  onReservationsError,
}: CommitmentsProps) {
  const [commitments, setCommitments] = useState<Commitment[]>([])
  const [periods, setPeriods] = useState<CommitmentPeriod[]>([])
  const [payments, setPayments] = useState<PaymentLink[]>([])
  const [waivers, setWaivers] = useState<PeriodWaiver[]>([])
  const [expenses, setExpenses] = useState<ExpenseOption[]>([])
  const [events, setEvents] = useState<CommitmentEvent[]>([])
  const [setupAt, setSetupAt] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<Commitment | null>(null)
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [frequency, setFrequency] = useState<'once' | 'monthly'>('once')
  const [dueDate, setDueDate] = useState(currentDateInLagos)
  const [endsOn, setEndsOn] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [activePeriod, setActivePeriod] = useState<CommitmentPeriod | null>(null)
  const [paymentDescription, setPaymentDescription] = useState('')
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentDate, setPaymentDate] = useState(currentDateInLagos)
  const [linkPeriod, setLinkPeriod] = useState<CommitmentPeriod | null>(null)
  const [selectedExpenseId, setSelectedExpenseId] = useState('')
  const [reasonDialog, setReasonDialog] = useState<{ action: 'cancel' | 'unlink' | 'reassign'; id: string; periodId?: string; categoryId?: string } | null>(null)
  const [reason, setReason] = useState('')

  const activeExpenseCategories = useMemo(
    () => categories.filter((category) => category.category_type === 'expense' && !category.archived_at),
    [categories],
  )

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    onReservationsChange(null)
    onPlanningReservationsChange([])
    const { error: generationError } = await supabase.rpc('ensure_commitment_periods')
    if (generationError) {
      setError(generationError.message)
      onReservationsError(generationError.message)
      setLoading(false)
      return
    }

    const { data: setup, error: setupError } = await supabase
      .from('safe_to_spend_setups')
      .select('setup_at')
      .eq('user_id', session.user.id)
      .maybeSingle()
    if (setupError) {
      setError(setupError.message)
      onReservationsError(setupError.message)
      setLoading(false)
      return
    }

    const [
      { data: commitmentRows, error: commitmentError },
      { data: periodRows, error: periodError },
      { data: paymentRows, error: paymentError },
      { data: waiverRows, error: waiverError },
      { data: eventRows, error: eventError },
      { data: expenseRows, error: expenseError },
    ] = await Promise.all([
      supabase.from('commitments').select('id,name,amount,frequency,first_due_on,ends_on,category_id,category_name,status').order('first_due_on'),
      supabase.from('commitment_periods').select('id,commitment_id,period_start,due_on,amount_due,category_id,category_name,status').order('due_on'),
      supabase.from('commitment_payment_links').select('id,commitment_period_id,expense_id,amount,paid_at,unlinked_at,unlink_reason').order('paid_at', { ascending: false }),
      supabase.from('commitment_period_waivers').select('commitment_period_id,amount_released'),
      supabase.from('commitment_events').select('id,commitment_id,event_type,created_at,reason').order('created_at', { ascending: false }),
      setup
        ? supabase.from('expenses').select('id,description,amount,category_id,created_at').eq('entry_type', 'expense').gte('created_at', setup.setup_at).order('created_at', { ascending: false }).limit(100)
        : Promise.resolve({ data: [], error: null }),
    ])
    const loadError = commitmentError ?? periodError ?? paymentError ?? waiverError ?? eventError ?? expenseError
    if (loadError) {
      setError(loadError.message)
      onReservationsError(loadError.message)
      setLoading(false)
      return
    }

    const normalizedPeriods = (periodRows ?? []).map((row) => ({ ...row, amount_due: Number(row.amount_due) }))
    const normalizedPayments = (paymentRows ?? []).map((row) => ({ ...row, amount: Number(row.amount) }))
    const normalizedWaivers = (waiverRows ?? []).map((row) => ({ ...row, amount_released: Number(row.amount_released) }))
    const normalizedCommitments = (commitmentRows ?? []).map((row) => ({ ...row, amount: Number(row.amount) }))
    setSetupAt(setup?.setup_at ?? null)
    setCommitments(normalizedCommitments)
    setPeriods(normalizedPeriods)
    setPayments(normalizedPayments)
    setWaivers(normalizedWaivers)
    setEvents(eventRows ?? [])
    setExpenses((expenseRows ?? []).map((row) => ({ ...row, amount: Number(row.amount) })))
    const outstandingReservations = buildOutstandingCommitmentReservations(
      normalizedPeriods,
      normalizedPayments,
      normalizedWaivers,
      currentMonthStartInLagos(),
    )
    onReservationsChange(outstandingReservations)
    const nextMonthStart = new Date(`${currentMonthStartInLagos()}T00:00:00.000Z`)
    nextMonthStart.setUTCMonth(nextMonthStart.getUTCMonth() + 1)
    const forecastThrough = new Date(`${currentDateInLagos()}T00:00:00.000Z`)
    forecastThrough.setUTCDate(forecastThrough.getUTCDate() + 45)
    const futureReservations = buildUpcomingCommitmentReservations(
      normalizedCommitments,
      nextMonthStart.toISOString().slice(0, 10),
      forecastThrough.toISOString().slice(0, 10),
    )
    onPlanningReservationsChange([...outstandingReservations, ...futureReservations])
    setLoading(false)
  }, [onPlanningReservationsChange, onReservationsChange, onReservationsError, session.user.id])

  useEffect(() => {
    let active = true
    const runLoad = () => {
      const timeout = window.setTimeout(() => {
        if (!active) return
        const message = 'Loading commitments timed out. You can continue using the dashboard.'
        setError(message)
        setLoading(false)
        onReservationsError(message)
      }, 8000)
      void load().catch((loadError: unknown) => {
        if (!active) return
        const message = loadError instanceof Error ? loadError.message : 'Could not load commitments.'
        setError(message)
        setLoading(false)
        onReservationsError(message)
      }).finally(() => window.clearTimeout(timeout))
    }
    const timer = window.setTimeout(runLoad, 0)
    const channel = supabase
      .channel(`commitments-${session.user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'commitments', filter: `user_id=eq.${session.user.id}` }, runLoad)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'commitment_periods', filter: `user_id=eq.${session.user.id}` }, runLoad)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'commitment_payment_links', filter: `user_id=eq.${session.user.id}` }, runLoad)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'commitment_period_waivers', filter: `user_id=eq.${session.user.id}` }, runLoad)
      .subscribe()
    return () => {
      active = false
      window.clearTimeout(timer)
      void supabase.removeChannel(channel)
    }
  }, [load, onReservationsError, session.user.id])

  function resetForm() {
    setEditing(null)
    setName('')
    setAmount('')
    setFrequency('once')
    setDueDate(currentDateInLagos())
    setEndsOn('')
    setCategoryId(activeExpenseCategories[0]?.id ?? '')
    setShowForm(false)
  }

  function startCreate() {
    setError('')
    setNotice('')
    setEditing(null)
    setName('')
    setAmount('')
    setFrequency('once')
    setDueDate(currentDateInLagos())
    setEndsOn('')
    setCategoryId(activeExpenseCategories[0]?.id ?? '')
    setShowForm(true)
  }

  function startEdit(commitment: Commitment) {
    setError('')
    setNotice('')
    setEditing(commitment)
    setName(commitment.name)
    setAmount(String(commitment.amount))
    setFrequency(commitment.frequency)
    setDueDate(commitment.first_due_on)
    setEndsOn(commitment.ends_on ?? '')
    setCategoryId(commitment.category_id ?? '')
    setShowForm(true)
  }

  async function saveCommitment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsedAmount = Number(amount)
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || !name.trim() || !categoryId || !dueDate) {
      setError('Enter a name, positive amount, due date and active expense category.')
      return
    }
    setSaving(true)
    setError('')
    const args = {
      p_name: name.trim(),
      p_amount: parsedAmount,
      p_frequency: frequency,
      p_first_due_on: dueDate,
      p_ends_on: frequency === 'monthly' && endsOn ? endsOn : null,
      p_category_id: categoryId,
    }
    const { error: rpcError } = editing
      ? await supabase.rpc('update_commitment', { p_commitment_id: editing.id, ...args })
      : await supabase.rpc('create_commitment', args)
    if (rpcError) {
      setError(rpcError.message)
      setSaving(false)
      return
    }
    resetForm()
    setNotice(editing ? 'Commitment updated.' : 'Commitment created.')
    await load()
    onChange()
    setSaving(false)
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!activePeriod) return
    const parsedAmount = Number(paymentAmount)
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || !paymentDescription.trim() || !paymentDate) {
      setError('Enter a description, positive payment amount and payment date.')
      return
    }
    setSaving(true)
    setError('')
    const timestamp = new Date(`${paymentDate}T12:00:00+01:00`).toISOString()
    const { error: rpcError } = await supabase.rpc('record_commitment_payment', {
      p_commitment_period_id: activePeriod.id,
      p_description: paymentDescription.trim(),
      p_amount: parsedAmount,
      p_occurred_at: timestamp,
    })
    if (rpcError) {
      setError(rpcError.message)
      setSaving(false)
      return
    }
    setActivePeriod(null)
    setPaymentDescription('')
    setPaymentAmount('')
    setNotice('Payment recorded as an expense and linked to this commitment.')
    await load()
    onChange()
    setSaving(false)
  }

  async function linkExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!linkPeriod || !selectedExpenseId) {
      setError('Select an existing expense to link.')
      return
    }
    setSaving(true)
    setError('')
    const { error: rpcError } = await supabase.rpc('link_existing_commitment_expense', {
      p_commitment_period_id: linkPeriod.id,
      p_expense_id: selectedExpenseId,
    })
    if (rpcError) {
      setError(rpcError.message)
      setSaving(false)
      return
    }
    setLinkPeriod(null)
    setSelectedExpenseId('')
    setNotice('Existing expense linked; no duplicate transaction was created.')
    await load()
    onChange()
    setSaving(false)
  }

  async function runReasonAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!reasonDialog || !reason.trim()) {
      setError('A reason is required.')
      return
    }
    setSaving(true)
    setError('')
    let rpcError: { message: string } | null = null
    if (reasonDialog.action === 'cancel') {
      const result = await supabase.rpc('cancel_commitment', { p_commitment_id: reasonDialog.id, p_reason: reason.trim() })
      rpcError = result.error
    } else if (reasonDialog.action === 'unlink') {
      const result = await supabase.rpc('unlink_commitment_payment', { p_payment_link_id: reasonDialog.id, p_reason: reason.trim() })
      rpcError = result.error
    } else if (reasonDialog.periodId && reasonDialog.categoryId) {
      const result = await supabase.rpc('reassign_commitment_period_category', {
        p_commitment_period_id: reasonDialog.periodId,
        p_new_category_id: reasonDialog.categoryId,
        p_reason: reason.trim(),
      })
      rpcError = result.error
    }
    if (rpcError) {
      setError(rpcError.message)
      setSaving(false)
      return
    }
    setReasonDialog(null)
    setReason('')
    setNotice(reasonDialog.action === 'cancel' ? 'Commitment cancelled. Current and overdue periods remain reserved.' : reasonDialog.action === 'unlink' ? 'Payment unlinked. The expense remains in your transactions.' : 'Commitment period category reassigned.')
    await load()
    onChange()
    setSaving(false)
  }

  function outstanding(period: CommitmentPeriod): number {
    return outstandingCommitmentAmount(period.amount_due, period.id, payments, waivers)
  }

  function expensesEligibleFor(period: CommitmentPeriod): ExpenseOption[] {
    if (!setupAt) return []
    const balance = outstanding(period)
    return expenses.filter((expense) =>
      expense.category_id === period.category_id
      && expense.created_at >= setupAt
      && expense.amount <= balance
      && !payments.some((payment) => payment.expense_id === expense.id && !payment.unlinked_at),
    )
  }

  const commitmentById = new Map(commitments.map((commitment) => [commitment.id, commitment]))
  const today = currentDateInLagos()
  const visiblePeriods = periods
    .filter((period) => period.status === 'open')
    .sort((left, right) => left.due_on.localeCompare(right.due_on))
  const historyPayments = payments.slice(0, 25)
  const eligibleExistingExpenses = linkPeriod ? expensesEligibleFor(linkPeriod) : []

  return (
    <section className="panel commitments-panel" id="commitments" aria-labelledby="commitments-title">
      <div className="panel-heading">
        <div><p className="section-kicker">PLAN AHEAD WITH CONFIDENCE</p><h2 id="commitments-title">Commitments</h2></div>
        <button className="manage-categories-button" type="button" onClick={startCreate}>Add commitment</button>
      </div>
      <p className="commitments-intro">Track bills and planned payments. Unpaid current and overdue commitments are included in Reserved Money.</p>
      {error && <p className="commitment-error" role="alert">{error}</p>}
      {notice && <p className="commitment-success" role="status">{notice}</p>}
      {loading ? (
        <p className="commitment-empty" aria-live="polite">Loading your commitments…</p>
      ) : commitments.length === 0 ? (
        <div className="commitment-empty"><strong>No commitments yet</strong><span>Add a bill or recurring monthly payment to reserve it from your Safe-to-Spend.</span></div>
      ) : (
        <div className="commitment-list">
          {commitments.map((commitment) => {
            const commitmentPeriods = visiblePeriods.filter((period) => period.commitment_id === commitment.id)
            const latestDue = commitmentPeriods[0]
            const totalOutstanding = commitmentPeriods.reduce((total, period) => total + outstanding(period), 0)
            return (
              <article className={`commitment-card${commitment.status === 'cancelled' ? ' is-cancelled' : ''}`} key={commitment.id}>
                <div className="commitment-card-heading">
                  <div>
                    <span className="commitment-frequency">{commitment.frequency === 'monthly' ? 'Monthly' : 'One-time'}</span>
                    <h3>{commitment.name}</h3>
                    <p>{commitment.category_name} · {money(commitment.amount)} per period</p>
                  </div>
                  <span className={`commitment-status ${commitment.status === 'active' ? 'status-active' : 'status-cancelled'}`}>{commitment.status}</span>
                </div>
                <div className="commitment-summary">
                  <span>{latestDue ? (latestDue.due_on < today ? 'Overdue' : `Due ${displayDate(latestDue.due_on)}`) : `Starts ${displayDate(commitment.first_due_on)}`}</span>
                  <strong>{money(totalOutstanding)} outstanding</strong>
                </div>
                {commitmentPeriods.length > 0 && (
                  <div className="commitment-period-list">
                    {commitmentPeriods.map((period) => {
                      const remaining = outstanding(period)
                      const paid = period.amount_due - remaining - waivers.filter((waiver) => waiver.commitment_period_id === period.id).reduce((sum, waiver) => sum + waiver.amount_released, 0)
                      const categoryUnavailable = !activeExpenseCategories.some((category) => category.id === period.category_id)
                      return (
                        <div className="commitment-period-row" key={period.id}>
                          <div>
                            <strong>{displayDate(period.due_on)}</strong>
                            <span>{remaining === 0 ? 'Paid or released' : `${money(paid)} paid · ${money(remaining)} left`}</span>
                          </div>
                          <div className="commitment-actions">
                            {remaining > 0 && period.status === 'open' && (
                              <>
                                <button type="button" className="button button-primary" disabled={categoryUnavailable || saving} onClick={() => { setError(''); setActivePeriod(period); setPaymentAmount(String(remaining)); setPaymentDescription(commitment.name); setPaymentDate(currentDateInLagos()) }}>Record payment</button>
                              </>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
                {commitment.status === 'active' && (
                  <div className="commitment-actions commitment-management">
                    <button className="button button-secondary" type="button" onClick={() => startEdit(commitment)}>Edit</button>
                    <button className="button button-secondary commitment-cancel" type="button" onClick={() => { setReason(''); setReasonDialog({ action: 'cancel', id: commitment.id }) }}>Cancel commitment</button>
                  </div>
                )}
                {!latestDue && commitment.status === 'active' && <p className="commitment-period-note">No current or overdue period is due yet.</p>}
              </article>
            )
          })}
        </div>
      )}

      <details className="commitment-more-options">
        <summary>More options</summary>
      <div className="commitment-history">
        <h3>Payment history</h3>
        {historyPayments.length === 0 ? (
          <p className="commitment-period-note">Payments you record or link will appear here.</p>
        ) : historyPayments.map((payment) => {
          const period = periods.find((item) => item.id === payment.commitment_period_id)
          const commitment = period ? commitmentById.get(period.commitment_id) : undefined
          return (
            <div className="commitment-history-row" key={payment.id}>
              <div><strong>{commitment?.name ?? 'Commitment'}</strong><span>{displayDate(payment.paid_at.slice(0, 10))} · {payment.unlinked_at ? `Unlinked: ${payment.unlink_reason ?? 'corrected'}` : 'Linked payment'}</span></div>
              <strong>{money(payment.amount)}</strong>
              {!payment.unlinked_at && <button className="text-button" type="button" disabled={saving} onClick={() => { setReason(''); setReasonDialog({ action: 'unlink', id: payment.id }) }}>Unlink</button>}
            </div>
          )
        })}
      </div>
      {events.length > 0 && (
        <details className="commitment-audit">
          <summary>Commitment change history</summary>
          {events.slice(0, 20).map((event) => (
            <p key={event.id}><strong>{event.event_type}</strong> · {displayDate(event.created_at.slice(0, 10))}{event.reason ? ` · ${event.reason}` : ''}</p>
          ))}
        </details>
      )}
      </details>

      {showForm && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) resetForm() }}>
          <section className="expense-modal commitment-modal" role="dialog" aria-modal="true" aria-labelledby="commitment-form-title">
            <div className="modal-heading">
              <div><p className="section-kicker">PLAN YOUR OBLIGATIONS</p><h2 id="commitment-form-title">{editing ? 'Edit commitment' : 'Add commitment'}</h2></div>
              <button className="icon-button close-button" type="button" disabled={saving} aria-label="Close form" onClick={resetForm}>×</button>
            </div>
            <form onSubmit={saveCommitment}>
              <label className="form-label" htmlFor="commitment-name">Name</label>
              <input id="commitment-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required placeholder="e.g. House rent" />
              <label className="form-label" htmlFor="commitment-amount">Amount per payment</label>
              <div className="amount-input-wrap"><span>₦</span><input id="commitment-amount" type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required /></div>
              <label className="form-label" htmlFor="commitment-frequency">Frequency</label>
              <select id="commitment-frequency" value={frequency} onChange={(event) => setFrequency(event.target.value as 'once' | 'monthly')}>
                <option value="once">One-time</option><option value="monthly">Monthly</option>
              </select>
              <label className="form-label" htmlFor="commitment-due-date">First due date</label>
              <input id="commitment-due-date" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} required />
              {frequency === 'monthly' && <>
                <label className="form-label" htmlFor="commitment-end-date">End date (optional)</label>
                <input id="commitment-end-date" type="date" min={dueDate} value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
              </>}
              <label className="form-label" htmlFor="commitment-category">Expense category</label>
              <select id="commitment-category" value={categoryId} onChange={(event) => setCategoryId(event.target.value)} required>
                <option value="">Select a category</option>
                {activeExpenseCategories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
              </select>
              {editing?.frequency === 'once' && periods.some((period) => period.commitment_id === editing.id) && <p className="commitment-period-note">The due date cannot be changed after this one-time period has been generated.</p>}
              {activeExpenseCategories.length === 0 && <p className="commitment-error">No active expense categories are available.</p>}
              <button className="button button-primary modal-submit" type="submit" disabled={saving || activeExpenseCategories.length === 0}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Create commitment'}</button>
            </form>
          </section>
        </div>
      )}
      {activePeriod && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setActivePeriod(null) }}>
          <section className="expense-modal commitment-modal" role="dialog" aria-modal="true" aria-labelledby="payment-title">
            <div className="modal-heading"><div><p className="section-kicker">COMMITMENT PAYMENT</p><h2 id="payment-title">Record a payment</h2></div><button className="icon-button close-button" type="button" aria-label="Close payment form" onClick={() => setActivePeriod(null)}>×</button></div>
            <p className="commitment-period-note">Outstanding: {money(outstanding(activePeriod))}. This creates an ordinary expense and links it in one database transaction.</p>
            <form onSubmit={recordPayment}>
              <label className="form-label" htmlFor="payment-description">Description</label><input id="payment-description" value={paymentDescription} onChange={(event) => setPaymentDescription(event.target.value)} required maxLength={120} />
              <label className="form-label" htmlFor="payment-amount">Payment amount</label><div className="amount-input-wrap"><span>₦</span><input id="payment-amount" type="number" min="0.01" max={outstanding(activePeriod)} step="0.01" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} required /></div>
              <label className="form-label" htmlFor="payment-date">Payment date</label><input id="payment-date" type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} required />
              <button className="button button-primary modal-submit" type="submit" disabled={saving}>{saving ? 'Recording…' : 'Record payment'}</button>
            </form>
          </section>
        </div>
      )}
      {linkPeriod && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setLinkPeriod(null) }}>
          <section className="expense-modal commitment-modal" role="dialog" aria-modal="true" aria-labelledby="link-expense-title">
            <div className="modal-heading"><div><p className="section-kicker">USE A SAVED TRANSACTION</p><h2 id="link-expense-title">Link existing expense</h2></div><button className="icon-button close-button" type="button" aria-label="Close expense linking" onClick={() => setLinkPeriod(null)}>×</button></div>
            <p className="commitment-period-note">Only expenses in {linkPeriod.category_name} that fit the outstanding balance are shown. Linking does not create another expense.</p>
            <form onSubmit={linkExpense}>
              <label className="form-label" htmlFor="existing-expense">Expense</label>
              <select id="existing-expense" value={selectedExpenseId} onChange={(event) => setSelectedExpenseId(event.target.value)} required>
                <option value="">Select an expense</option>
                {eligibleExistingExpenses.map((expense) => <option value={expense.id} key={expense.id}>{expense.description} · {money(expense.amount)} · {displayDate(expense.created_at.slice(0, 10))}</option>)}
              </select>
              {eligibleExistingExpenses.length === 0 && <p className="commitment-period-note">No eligible unlinked expense was found for this category and balance.</p>}
              <button className="button button-primary modal-submit" type="submit" disabled={saving || eligibleExistingExpenses.length === 0}>{saving ? 'Linking…' : 'Link expense'}</button>
            </form>
          </section>
        </div>
      )}
      {reasonDialog && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setReasonDialog(null) }}>
          <section className="expense-modal commitment-modal" role="dialog" aria-modal="true" aria-labelledby="commitment-reason-title">
            <div className="modal-heading"><div><p className="section-kicker">CONFIRM CHANGE</p><h2 id="commitment-reason-title">{reasonDialog.action === 'cancel' ? 'Cancel commitment' : reasonDialog.action === 'unlink' ? 'Unlink payment' : 'Reassign category'}</h2></div><button className="icon-button close-button" type="button" aria-label="Close confirmation" onClick={() => setReasonDialog(null)}>×</button></div>
            <p className="commitment-period-note">{reasonDialog.action === 'cancel' ? 'Future periods will be stopped. Current-month and overdue balances remain reserved.' : reasonDialog.action === 'unlink' ? 'The expense stays in your transactions; its commitment balance will be restored.' : 'This period category can only be reassigned when the current category is unavailable and it has no active payment links.'}</p>
            <form onSubmit={runReasonAction}>
              <label className="form-label" htmlFor="commitment-action-reason">Reason</label><input id="commitment-action-reason" value={reason} onChange={(event) => setReason(event.target.value)} required maxLength={500} />
              <button className="button button-primary modal-submit" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Confirm'}</button>
            </form>
          </section>
        </div>
      )}
    </section>
  )
}
