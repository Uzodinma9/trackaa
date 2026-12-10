import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { AuthScreen, type AuthView } from './Auth'
import { CategoryManager, type CategoryRecord } from './Categories'
import { CommitmentsSection, SafeToSpendCard } from './Commitments'
import { SmartSpend } from './SmartSpend'
import {
  buildMonthlyBudgetSummary,
  sumMoney,
  type CommitmentReservation,
  type MonthlyBudgetInput,
  type SafeToSpendCalculation,
} from './financials'
import type { SmartSpendTransaction } from './smartSpendModel'
import { supabase } from './lib/supabase'
import './App.css'

type IconName =
  | 'grid'
  | 'arrows'
  | 'pie'
  | 'user'
  | 'plus'
  | 'eye'
  | 'arrow-up-right'
  | 'arrow-down-left'
  | 'shopping'
  | 'utensils'
  | 'car'
  | 'home'
  | 'heart'
  | 'dots'
  | 'close'
  | 'check'

type Transaction = {
  id: string
  name: string
  category: string
  categoryId: string | null
  date: string
  amount: number
  direction: 'income' | 'expense' | 'savings'
  occurredAt: string
  icon: IconName
  color: string
}

type ReceiptCapture = {
  id: string
  image_path: string
  original_name: string
  status: 'pending' | 'confirmed' | 'rejected'
  created_at: string
}

type SpendingCategory = {
  id: string
  user_id: string | null
  category_type: 'expense' | 'savings'
  name: string
  group_name: string
  archived_at: string | null
  spending_limit: number | null
  amount: number
  color: string
}

type DashboardPage = 'Home' | 'Analytics' | 'Transactions' | 'Budget' | 'Profile' | 'Smart Spend'
type TransactionFilter = 'all' | Transaction['direction']

const navigation: { label: Exclude<DashboardPage, 'Smart Spend'>; href: string; icon: IconName }[] = [
  { label: 'Home', href: '#home', icon: 'grid' },
  { label: 'Analytics', href: '#analytics', icon: 'pie' },
  { label: 'Transactions', href: '#transactions', icon: 'arrows' },
  { label: 'Budget', href: '#budget', icon: 'pie' },
  { label: 'Profile', href: '#profile', icon: 'user' },
]

type ExpenseRecord = {
  id: string
  description: string
  category: string
  category_id: string | null
  amount: number
  entry_type: Transaction['direction']
  occurred_at: string
}

async function fetchTransactionHistory(userId: string): Promise<{ rows: ExpenseRecord[]; error: string | null }> {
  const pageSize = 500
  const rows: ExpenseRecord[] = []

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('expenses')
      .select('id,description,category,category_id,amount,entry_type,occurred_at')
      .eq('user_id', userId)
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + pageSize - 1)

    if (error) return { rows: [], error: error.message }

    const page = data ?? []
    rows.push(...page)
    if (page.length < pageSize) return { rows, error: null }
  }
}

function pageFromHash(hash: string): DashboardPage {
  const page = navigation.find((item) => item.href === hash)?.label
  if (page) return page
  return hash === '#smart-spend' ? 'Smart Spend' : 'Home'
}

function transactionFilterFromValue(value: string): TransactionFilter {
  return value === 'income' || value === 'expense' || value === 'savings' ? value : 'all'
}

const money = (amount: number) =>
  new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 2,
  }).format(amount)

const preciseMoney = (amount: number) =>
  new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 2,
  }).format(amount)

function iconForCategory(group: string): IconName {
  if (group.includes('Housing')) return 'home'
  if (group.includes('Food')) return 'utensils'
  if (group.includes('Transport') || group === 'Travel') return 'car'
  if (group.includes('Health')) return 'heart'
  if (group.includes('Business')) return 'dots'
  return 'shopping'
}

function colorForCategory(group: string): string {
  if (group.includes('Food') || group.includes('Housing')) return 'lime'
  if (group.includes('Transport') || group === 'Travel') return 'blue'
  if (group.includes('Health') || group.includes('Education')) return 'purple'
  return 'orange'
}

function formatTransactionDate(value: string): string {
  return new Intl.DateTimeFormat('en-NG', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value))
}

function startOfMonthInLagos(date: Date, monthOffset = 0): Date {
  const parts = new Intl.DateTimeFormat('en-NG', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(date)
  const year = Number(parts.find((part) => part.type === 'year')?.value)
  const month = Number(parts.find((part) => part.type === 'month')?.value)
  return new Date(Date.UTC(year, month - 1 + monthOffset, 1, -1))
}

function dateTimeInputInLagos(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${value('year')}-${value('month')}-${value('day')}T${value('hour')}:${value('minute')}`
}

function currentDateTimeInputInLagos(): string {
  return dateTimeInputInLagos(new Date())
}

function currentMonthInLagos(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date)
  const year = parts.find((part) => part.type === 'year')?.value ?? ''
  const month = parts.find((part) => part.type === 'month')?.value ?? ''
  return `${year}-${month}`
}

function monthDateRange(month: string): { start: string; end: string } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month)
  if (!match) return null
  const year = Number(match[1])
  const monthNumber = Number(match[2])
  if (monthNumber < 1 || monthNumber > 12) return null
  const start = `${match[1]}-${match[2]}-01`
  const end = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10)
  return { start, end }
}

function dateTimeInLagosToISO(value: string): string {
  const parsed = new Date(`${value}:00+01:00`)
  if (Number.isNaN(parsed.getTime())) throw new Error('Enter a valid transaction date and time.')
  return parsed.toISOString()
}

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    grid: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>,
    arrows: <><path d="M7 7h12l-3.5-3.5" /><path d="M17 17H5l3.5 3.5" /><path d="M19 7l-3.5 3.5M5 17l3.5-3.5" /></>,
    pie: <><path d="M11 3.2a8.8 8.8 0 1 0 9.8 9.8H11z" /><path d="M14 3.2v6h6A8.8 8.8 0 0 0 14 3.2Z" /></>,
    user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    eye: <><path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
    'arrow-up-right': <><path d="M7 17 17 7M7 7h10v10" /></>,
    'arrow-down-left': <><path d="M17 7 7 17M17 17H7V7" /></>,
    shopping: <><path d="M5 8h14l1 12H4L5 8Z" /><path d="M9 9V6a3 3 0 0 1 6 0v3" /></>,
    utensils: <><path d="M7 3v7M4.5 3v4a2.5 2.5 0 0 0 5 0V3M7 9.5V21M16 3v18M16 3c3 2 4 5 0 8" /></>,
    car: <><path d="m5 11 1.5-5h11l1.5 5M3 11h18v7H3z" /><path d="M6 18v2m12-2v2M6 14h.01M18 14h.01" /></>,
    home: <><path d="m3 11 9-8 9 8v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" /><path d="M9 21v-7h6v7" /></>,
    heart: <path d="M20.8 8.8c0 5-8.8 11-8.8 11s-8.8-6-8.8-11a4.8 4.8 0 0 1 8.8-2.6 4.8 4.8 0 0 1 8.8 2.6Z" />,
    dots: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    check: <path d="m5 12 4 4L19 6" />,
  }

  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  )
}

function Brand() {
  return (
    <a className="brand" href="#home" aria-label="Trackaa home">
      <img className="brand-logo" src="/trackaa-logo.png" alt="TRACKAA logo" />
    </a>
  )
}

type DashboardProps = {
  session: Session
  onSignOut: () => Promise<void>
  onUpgrade: () => void
}

function Dashboard({ session, onSignOut, onUpgrade }: DashboardProps) {
  const [today, setToday] = useState(() => new Date())
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [spendingHistory, setSpendingHistory] = useState<SmartSpendTransaction[]>([])
  const [spendingHistoryError, setSpendingHistoryError] = useState('')
  const [categories, setCategories] = useState<SpendingCategory[]>([])
  const [receiptCaptures, setReceiptCaptures] = useState<ReceiptCapture[]>([])
  const [dataLoading, setDataLoading] = useState(true)
  const [dataError, setDataError] = useState('')
  const [showAddExpense, setShowAddExpense] = useState(false)
  const [showBudgetForm, setShowBudgetForm] = useState(false)
  const [budgetAmount, setBudgetAmount] = useState('')
  const [budgetCategoryId, setBudgetCategoryId] = useState('')
  const [budgetMonth, setBudgetMonth] = useState(() => currentMonthInLagos(new Date()))
  const [budgetError, setBudgetError] = useState('')
  const [budgetNotice, setBudgetNotice] = useState('')
  const [budgetSaving, setBudgetSaving] = useState(false)
  const [showReceiptCapture, setShowReceiptCapture] = useState(false)
  const [receiptToReview, setReceiptToReview] = useState<ReceiptCapture | null>(null)
  const [receiptPreview, setReceiptPreview] = useState('')
  const [entryType, setEntryType] = useState<'expense' | 'income' | 'savings'>('expense')
  const [showCategoryManager, setShowCategoryManager] = useState(false)
  const [showBalance, setShowBalance] = useState(true)
  const [activeSection, setActiveSection] = useState<DashboardPage>(() => pageFromHash(window.location.hash))
  const [transactionFilter, setTransactionFilter] = useState<TransactionFilter>('all')
  const [transactionsShown, setTransactionsShown] = useState(50)
  const [safeToSpendRefreshToken, setSafeToSpendRefreshToken] = useState(0)
  const [amount, setAmount] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [description, setDescription] = useState('')
  const [occurredAt, setOccurredAt] = useState(() => dateTimeInputInLagos(new Date()))
  const [receiptBusy, setReceiptBusy] = useState(false)
  const [accountError, setAccountError] = useState('')
  const [signingOut, setSigningOut] = useState(false)

  const userName =
    typeof session.user.user_metadata.full_name === 'string'
      ? session.user.user_metadata.full_name
      : session.user.email?.split('@')[0] ?? 'Guest'
  const firstName = userName.trim().split(/\s+/)[0] || 'Guest'
  const initials = userName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'G'
  const isGuest = session.user.is_anonymous === true

  const monthlyStart = startOfMonthInLagos(today).toISOString()
  const nextMonthStart = startOfMonthInLagos(today, 1).toISOString()
  const historyStart = startOfMonthInLagos(today, -3).toISOString()
  const currentMonthRange = monthDateRange(currentMonthInLagos(today))
  const [monthlyBudgets, setMonthlyBudgets] = useState<MonthlyBudgetInput[]>([])
  const [monthlyDataReady, setMonthlyDataReady] = useState(false)
  const [commitmentReservations, setCommitmentReservations] = useState<CommitmentReservation[]>([])
  const [commitmentPlanningReservations, setCommitmentPlanningReservations] = useState<CommitmentReservation[]>([])
  const [commitmentReservationsReady, setCommitmentReservationsReady] = useState(false)
  const [commitmentReservationsError, setCommitmentReservationsError] = useState('')
  const [safeToSpendSummary, setSafeToSpendSummary] = useState<SafeToSpendCalculation | null>(null)

  const handleCommitmentReservationsChange = useCallback((reservations: CommitmentReservation[] | null) => {
    setCommitmentReservationsReady(reservations !== null)
    setCommitmentReservationsError('')
    setCommitmentReservations(reservations ?? [])
  }, [])

  const handleCommitmentPlanningReservationsChange = useCallback((reservations: CommitmentReservation[]) => {
    setCommitmentPlanningReservations(reservations)
  }, [])

  const handleCommitmentReservationsError = useCallback((message: string) => {
    setCommitmentReservationsReady(false)
    setCommitmentReservationsError(message)
    setCommitmentReservations([])
  }, [])

  const handleSafeToSpendChange = useCallback((summary: SafeToSpendCalculation | null) => {
    setSafeToSpendSummary(summary)
  }, [])

  const loadDashboardData = useCallback(async () => {
    setDataError('')
    setDataLoading(true)
    setMonthlyDataReady(false)
    const [{ rows: expenseData, error: expenseError }, { data: categoryData, error: categoryError }, { data: limitData, error: limitError }, { data: budgetData, error: budgetError }, { data: captureData, error: captureError }, { data: historyData, error: historyError }] =
      await Promise.all([
        fetchTransactionHistory(session.user.id),
        supabase
          .from('categories')
          .select('id,user_id,category_type,name,group_name,archived_at')
          .order('group_name')
          .order('name'),
        supabase
          .from('category_spending_limits')
          .select('category_id,amount')
          .eq('user_id', session.user.id),
        supabase
          .from('budgets')
          .select('category_id,category,amount')
          .eq('user_id', session.user.id)
          .eq('period_start', currentMonthRange?.start ?? '')
          .eq('period_end', currentMonthRange?.end ?? ''),
        supabase
          .from('receipt_captures')
          .select('id,image_path,original_name,status,created_at')
          .eq('status', 'pending')
          .order('created_at', { ascending: false }),
        supabase
          .from('expenses')
          .select('amount,entry_type,category_id,occurred_at')
          .gte('occurred_at', historyStart)
          .lt('occurred_at', nextMonthStart)
          .order('occurred_at', { ascending: true }),
      ])

    const fetchError = expenseError ?? categoryError?.message ?? limitError?.message ?? budgetError?.message ?? captureError?.message
    if (fetchError) {
      setDataError(fetchError)
      setDataLoading(false)
      return
    }

    const invalidAmount = expenseData.some((item) => !Number.isFinite(Number(item.amount)))
      || (budgetData ?? []).some((item) => !Number.isFinite(Number(item.amount)))
      || (limitData ?? []).some((item) => !Number.isFinite(Number(item.amount)))
      || (historyData ?? []).some((item) => !Number.isFinite(Number(item.amount)))
    if (invalidAmount) {
      setDataError('Financial records include an invalid amount and cannot be summarized.')
      setMonthlyDataReady(false)
      setDataLoading(false)
      return
    }

    const limits = new Map((limitData ?? []).map((item) => [item.category_id, Number(item.amount)]))
    const categoryRecords = (categoryData ?? []).map((item) => ({
      ...item,
      spending_limit: limits.get(item.id) ?? null,
      amount: 0,
      color: colorForCategory(item.group_name),
    }))
    const categoryById = new Map(categoryRecords.map((item) => [item.id, item]))
    const expenseRecords: Transaction[] = expenseData.map((item) => {
      const relatedCategory = item.category_id ? categoryById.get(item.category_id) : undefined
      return {
        id: item.id,
        name: item.description,
        category: item.category,
        categoryId: item.category_id,
        date: formatTransactionDate(item.occurred_at),
        amount: Number(item.amount),
        direction: item.entry_type,
        occurredAt: item.occurred_at,
        icon: item.entry_type === 'income' ? 'arrow-down-left' : iconForCategory(relatedCategory?.group_name ?? ''),
        color: item.entry_type === 'income' ? 'mint' : colorForCategory(relatedCategory?.group_name ?? ''),
      }
    })

    const monthStartTime = Date.parse(monthlyStart)
    const nextMonthStartTime = Date.parse(nextMonthStart)
    for (const transaction of expenseRecords) {
      if (transaction.direction !== 'expense') continue
      const occurredAtTime = Date.parse(transaction.occurredAt)
      if (occurredAtTime < monthStartTime || occurredAtTime >= nextMonthStartTime) continue
      const categoryRecord = transaction.categoryId ? categoryById.get(transaction.categoryId) : undefined
      if (categoryRecord) categoryRecord.amount += transaction.amount
    }
    setTransactions(expenseRecords)
    setSpendingHistoryError(historyError?.message ?? '')
    setSpendingHistory((historyData ?? []).map((item) => ({
      amount: Number(item.amount),
      occurredAt: item.occurred_at,
      direction: item.entry_type,
      categoryId: item.category_id,
    })))
    setCategories(categoryRecords)
    setReceiptCaptures(captureData ?? [])
    setMonthlyBudgets((budgetData ?? []).map((budget) => ({
      categoryId: budget.category_id,
      category: budget.category,
      amount: Number(budget.amount),
    })))
    setMonthlyDataReady(true)
    setSafeToSpendRefreshToken((token) => token + 1)
    setDataLoading(false)
  }, [currentMonthRange?.end, currentMonthRange?.start, historyStart, monthlyStart, nextMonthStart, session.user.id])

  useEffect(() => {
    const timer = window.setTimeout(() => void loadDashboardData(), 0)
    return () => window.clearTimeout(timer)
  }, [loadDashboardData])

  useEffect(() => {
    const nextMonthStart = startOfMonthInLagos(today, 1)
    const timer = window.setTimeout(
      () => {
        setMonthlyDataReady(false)
        setToday(new Date())
      },
      Math.max(nextMonthStart.getTime() - Date.now() + 100, 100),
    )
    return () => window.clearTimeout(timer)
  }, [today])

  useEffect(() => {
    const syncPageFromHash = () => setActiveSection(pageFromHash(window.location.hash))
    window.addEventListener('hashchange', syncPageFromHash)
    return () => window.removeEventListener('hashchange', syncPageFromHash)
  }, [])

  useEffect(() => {
    const channel = supabase
      .channel(`dashboard-financial-${session.user.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'expenses',
          filter: `user_id=eq.${session.user.id}`,
        },
        () => void loadDashboardData(),
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'budgets',
          filter: `user_id=eq.${session.user.id}`,
        },
        () => void loadDashboardData(),
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [loadDashboardData, session.user.id])

  const monthlyTransactions = useMemo(() => {
    const monthStartTime = Date.parse(monthlyStart)
    const nextMonthStartTime = Date.parse(nextMonthStart)
    return transactions.filter((transaction) => {
      const occurredAtTime = Date.parse(transaction.occurredAt)
      return occurredAtTime >= monthStartTime && occurredAtTime < nextMonthStartTime
    })
  }, [monthlyStart, nextMonthStart, transactions])
  const visibleTransactions = transactionFilter === 'all'
    ? transactions
    : transactions.filter((transaction) => transaction.direction === transactionFilter)
  const monthlyIncome = sumMoney(monthlyTransactions
    .filter((transaction) => transaction.direction === 'income')
    .map((transaction) => transaction.amount))
  const monthlyExpenses = sumMoney(monthlyTransactions
    .filter((transaction) => transaction.direction === 'expense')
    .map((transaction) => transaction.amount))
  const monthlySavings = sumMoney(monthlyTransactions
    .filter((transaction) => transaction.direction === 'savings')
    .map((transaction) => transaction.amount))
  const monthlyBudgetSummary = useMemo(
    () => buildMonthlyBudgetSummary(monthlyBudgets, categories, monthlyTransactions),
    [monthlyBudgets, categories, monthlyTransactions],
  )
  const smartSpendBudgets = useMemo(
    () => monthlyBudgetSummary.lines.map((line) => ({
      categoryId: line.resolvedCategoryId,
      amount: line.amount,
    })),
    [monthlyBudgetSummary],
  )
  const monthlyBudget = monthlyBudgetSummary.totalBudget
  const budgetSpent = monthlyBudgetSummary.budgetSpent
  const budgetRemaining = monthlyBudgetSummary.totalRemaining
  const budgetProgress = monthlyBudget > 0 ? Math.min((budgetSpent / monthlyBudget) * 100, 100) : 0
  const overallBudgetExcess = Math.max(monthlyExpenses - monthlyBudget, 0)
  const spendingOutsideBudgetedCategories = Math.max(monthlyExpenses - budgetSpent, 0)
  const budgetWarnings = monthlyBudgetSummary.lines.filter((line) => line.status !== 'on-track')
  const safeToSpendCalculation = monthlyDataReady && commitmentReservationsReady
    && !commitmentReservationsError
    ? safeToSpendSummary
    : null
  const todayInLagos = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(today)
  const todayAtMidnight = Date.parse(`${todayInLagos}T00:00:00.000Z`)
  const commitmentsOverdue = commitmentReservationsReady
    ? commitmentReservations.filter((reservation) => reservation.dueOn < todayInLagos)
    : []
  const commitmentsDueSoon = commitmentReservationsReady ? commitmentReservations.filter((reservation) => {
    const daysUntilDue = (Date.parse(`${reservation.dueOn}T00:00:00.000Z`) - todayAtMidnight) / 86_400_000
    return daysUntilDue >= 0 && daysUntilDue <= 7
  }) : []
  const categoryTotal = categories.reduce((total, item) => total + item.amount, 0)
  const categoriesWithSpending = categories
    .filter((item) => item.amount > 0 || item.spending_limit !== null)
    .sort((left, right) => right.amount - left.amount)
  const activeCategories = categories.filter((item) => !item.archived_at)
  const savingsCategory = activeCategories.find((item) => item.category_type === 'savings')
  const expenseCategories = activeCategories.filter((item) => item.category_type === 'expense')
  const entryCategories = entryType === 'savings'
    ? savingsCategory ? [savingsCategory] : []
    : expenseCategories
  const selectedCategoryId = entryCategories.some((item) => item.id === categoryId)
    ? categoryId
    : entryCategories[0]?.id ?? ''

  async function createBudget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBudgetError('')
    setBudgetNotice('')
    const parsedAmount = Number(budgetAmount)
    const selectedCategory = expenseCategories.find((item) => item.id === budgetCategoryId)
    const period = monthDateRange(budgetMonth)

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setBudgetError('Enter a budget amount greater than ₦0.')
      return
    }
    if (!selectedCategory) {
      setBudgetError('Select an active category for this budget.')
      return
    }
    if (!period) {
      setBudgetError('Select a valid budget month.')
      return
    }

    setBudgetSaving(true)
    const { data: existingBudget, error: lookupError } = await supabase
      .from('budgets')
      .select('id')
      .eq('user_id', session.user.id)
      .eq('category', selectedCategory.name)
      .eq('period_start', period.start)
      .maybeSingle()

    if (lookupError) {
      setBudgetError(`Could not check for an existing budget: ${lookupError.message}`)
      setBudgetSaving(false)
      return
    }
    if (existingBudget) {
      setBudgetError('A budget already exists for this category and month.')
      setBudgetSaving(false)
      return
    }

    const { error } = await supabase.from('budgets').insert({
      user_id: session.user.id,
      category: selectedCategory.name,
      category_id: selectedCategory.id,
      amount: parsedAmount,
      period_start: period.start,
      period_end: period.end,
    })
    if (error) {
      setBudgetError(error.code === '23505'
        ? 'A budget already exists for this category and month.'
        : `Could not create budget: ${error.message}`)
      setBudgetSaving(false)
      return
    }

    setShowBudgetForm(false)
    setBudgetAmount('')
    setBudgetMonth(currentMonthInLagos(today))
    setBudgetNotice('Monthly budget created successfully.')
    await loadDashboardData()
    setBudgetSaving(false)
  }

  async function addExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setDataError('')
    const expenseAmount = Number(amount)
    const selectedCategory = entryType === 'savings'
      ? savingsCategory
      : expenseCategories.find((item) => item.id === categoryId) ?? expenseCategories[0]
    if (!Number.isFinite(expenseAmount) || expenseAmount <= 0 || (entryType !== 'income' && !selectedCategory)) {
      setDataError(`Enter a valid amount${entryType !== 'income' && !selectedCategory ? ' and select an available category' : ''}.`)
      return
    }

    setDataLoading(true)
    const { error } = await supabase.from('expenses').insert({
      description: description.trim() || (entryType === 'income' ? 'Income' : selectedCategory?.name ?? 'Expense'),
      category: entryType === 'income' ? 'Income' : selectedCategory?.name ?? 'Expense',
      category_id: entryType === 'income' ? null : selectedCategory?.id,
      amount: expenseAmount,
      entry_type: entryType,
      occurred_at: dateTimeInLagosToISO(occurredAt),
    })
    if (error) {
      setDataError(error.message)
      setDataLoading(false)
      return
    }

    setAmount('')
    setDescription('')
    setOccurredAt(currentDateTimeInputInLagos())
    setShowAddExpense(false)
    await loadDashboardData()
  }

  async function uploadReceipt(file: File | undefined) {
    if (!file) return
    setDataError('')
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp']
    if (!allowedTypes.includes(file.type)) {
      setDataError('Choose a JPG, PNG, or WebP image.')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      setDataError('Receipt images must be 10 MB or smaller.')
      return
    }

    setReceiptBusy(true)
    const extension = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1]
    const imagePath = `${session.user.id}/${crypto.randomUUID()}.${extension}`
    const { error: uploadError } = await supabase.storage
      .from('transactions-receipt')
      .upload(imagePath, file, { contentType: file.type, upsert: false })

    if (uploadError) {
      setDataError(`Could not upload receipt: ${uploadError.message}`)
      setReceiptBusy(false)
      return
    }

    const { error: captureError } = await supabase.from('receipt_captures').insert({
      user_id: session.user.id,
      image_path: imagePath,
      original_name: file.name,
      content_type: file.type,
      file_size: file.size,
    })

    if (captureError) {
      const { error: cleanupError } = await supabase.storage.from('transactions-receipt').remove([imagePath])
      setDataError(cleanupError
        ? `Could not save receipt details: ${captureError.message}. Uploaded image cleanup also failed: ${cleanupError.message}`
        : `Could not save receipt details: ${captureError.message}`)
      setReceiptBusy(false)
      return
    }

    setShowReceiptCapture(false)
    await loadDashboardData()
    setReceiptBusy(false)
  }

  async function reviewReceipt(capture: ReceiptCapture) {
    setDataError('')
    const { data, error } = await supabase.storage
      .from('transactions-receipt')
      .createSignedUrl(capture.image_path, 60)
    if (error) {
      setDataError(`Could not open private receipt: ${error.message}`)
      return
    }
    setReceiptToReview(capture)
    setReceiptPreview(data.signedUrl)
    setEntryType('expense')
    setDescription('')
    setAmount('')
    setOccurredAt(dateTimeInputInLagos(new Date(capture.created_at)))
    setCategoryId(expenseCategories[0]?.id ?? '')
    setShowAddExpense(true)
  }

  async function removeReceipt(capture: ReceiptCapture) {
    setDataError('')
    const { error: storageError } = await supabase.storage
      .from('transactions-receipt')
      .remove([capture.image_path])
    if (storageError) {
      setDataError(`Could not delete the receipt image: ${storageError.message}`)
      return
    }
    const { error: rowError } = await supabase
      .from('receipt_captures')
      .delete()
      .eq('id', capture.id)
      .eq('user_id', session.user.id)
    if (rowError) {
      setDataError(`The image was deleted, but its receipt record could not be removed: ${rowError.message}`)
      return
    }
    setReceiptCaptures((current) => current.filter((item) => item.id !== capture.id))
  }

  async function confirmReceipt(event: FormEvent<HTMLFormElement>) {
    if (!receiptToReview) return
    event.preventDefault()
    setDataError('')
    const expenseAmount = Number(amount)
    const selectedCategory = entryType === 'savings'
      ? savingsCategory
      : expenseCategories.find((item) => item.id === categoryId)
    if (!Number.isFinite(expenseAmount) || expenseAmount <= 0 || (entryType !== 'income' && !selectedCategory)) {
      setDataError(`Enter an amount${entryType !== 'income' && !selectedCategory ? ' and select an available category' : ''} before confirming this ${entryType}.`)
      return
    }
    setDataLoading(true)
    const { data: expenseId, error } = await supabase.rpc('confirm_receipt_capture', {
      p_capture_id: receiptToReview.id,
      p_description: description.trim() || (entryType === 'income' ? 'Income' : selectedCategory?.name ?? 'Expense'),
      p_category_id: entryType === 'income' ? null : selectedCategory?.id ?? null,
      p_amount: expenseAmount,
      p_entry_type: entryType,
      p_occurred_at: dateTimeInLagosToISO(occurredAt),
    })
    if (error) {
      setDataError(`Could not confirm receipt: ${error.message}`)
      setDataLoading(false)
      return
    }
    if (!expenseId) {
      setDataError('The receipt review did not return a saved transaction.')
      setDataLoading(false)
      return
    }
    setReceiptToReview(null)
    setReceiptPreview('')
    setShowAddExpense(false)
    await loadDashboardData()
  }

  async function rejectReceipt(capture: ReceiptCapture) {
    const { error: storageError } = await supabase.storage
      .from('transactions-receipt')
      .remove([capture.image_path])
    if (storageError) {
      setDataError(`Could not delete the rejected receipt image: ${storageError.message}`)
      return
    }
    const { error } = await supabase
      .from('receipt_captures')
      .delete()
      .eq('id', capture.id)
      .eq('user_id', session.user.id)
    if (error) {
      setDataError(`The rejected image was deleted, but its record could not be removed: ${error.message}`)
      return
    }
    setReceiptToReview(null)
    setReceiptPreview('')
    setShowAddExpense(false)
    await loadDashboardData()
  }

  async function changeTransactionCategory(transactionId: string, nextCategoryId: string) {
    const selectedCategory = activeCategories.find((item) => item.id === nextCategoryId)
    if (!selectedCategory) return
    setDataLoading(true)
    const { error } = await supabase
      .from('expenses')
      .update({ category: selectedCategory.name, category_id: selectedCategory.id })
      .eq('id', transactionId)
      .eq('user_id', session.user.id)

    if (error) {
      setDataError(error.message)
      setDataLoading(false)
      return
    }
    await loadDashboardData()
  }

  const updateManagedCategories = useCallback((records: CategoryRecord[]) => {
    setCategories((current) => {
      const amounts = new Map(current.map((item) => [item.id, item.amount]))
      return records.map((item) => ({
        ...item,
        amount: amounts.get(item.id) ?? 0,
        color: colorForCategory(item.group_name),
      }))
    })
  }, [])

  function openAddTransaction(type: Transaction['direction'] = 'expense') {
    setEntryType(type)
    setReceiptToReview(null)
    setShowAddExpense(true)
  }

  async function handleSignOut() {
    setAccountError('')
    setSigningOut(true)
    try {
      await onSignOut()
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : 'Unable to log out. Please try again.')
    } finally {
      setSigningOut(false)
    }
  }

  const nav = (
    <nav className="navigation" aria-label="Main navigation">
      {navigation.map((item) => (
        <a
          className={`nav-link${activeSection === item.label ? ' active' : ''}`}
          href={item.href}
          key={item.label}
          aria-current={activeSection === item.label ? 'page' : undefined}
          onClick={() => setActiveSection(item.label)}
        >
          <Icon name={item.icon} size={19} />
          <span>{item.label}</span>
          {item.label === 'Transactions' && <span className="nav-count">{transactions.length}</span>}
        </a>
      ))}
    </nav>
  )

  return (
    <div className="app-shell" id="dashboard">
      <aside className="sidebar">
        <Brand />
        <div className="sidebar-label">MENU</div>
        {nav}
        <div className="sidebar-bottom">
          <div className="sidebar-tip">
            <span className="tip-sparkle">✳</span>
            <p>A little progress<br />adds up every day.</p>
            <span className="tip-caption">You’re doing great, {firstName}.</span>
          </div>
          <div className="sidebar-user">
            <div className="avatar">{initials}</div>
            <div className="user-copy"><strong>{userName}</strong><span>{isGuest ? 'Guest account' : 'Personal account'}</span></div>
            <button className="account-menu-button" disabled={signingOut} onClick={() => void handleSignOut()}>
              {signingOut ? '…' : 'Log out'}
            </button>
          </div>
          {isGuest && <button className="account-action" onClick={onUpgrade}>Upgrade to email account</button>}
          {accountError && <p className="account-error" role="alert">{accountError}</p>}
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="breadcrumb"><span>Pages</span><span className="breadcrumb-slash">/</span><strong>{activeSection}</strong></div>
          <div className="topbar-actions">
            <span className="today-label">
              {new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(today)}
            </span>
            <a className="topbar-profile" href="#profile" aria-label="Go to profile"><span className="avatar avatar-small">{initials}</span><span>{firstName}</span><span className="chevron">⌄</span></a>
          </div>
        </header>

        <main className="dashboard-content">
          {activeSection === 'Home' ? (
            <>
              <section className="welcome-row home-welcome" id="home">
                <div>
                  <p className="eyebrow">{new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(today).toUpperCase()} <span className="eyebrow-dot" /></p>
                  <h1>Good morning, {firstName} <span className="wave">✳</span></h1>
                  <p className="welcome-subtitle">Your personal finance and salary management assistant.</p>
                </div>
              </section>
              <section className="home-feature-grid" aria-label="Trackaa home actions">
                <article className="panel home-feature-card">
                  <span className="home-feature-icon"><Icon name="eye" size={22} /></span>
                  <h2>CAPTURE RECEIPT</h2>
                  <p>Capture your receipts and record your expenses effortlessly.</p>
                  <button className="button button-primary" type="button" onClick={() => setShowReceiptCapture(true)}>
                    Capture receipt
                  </button>
                </article>
                <article className="panel home-feature-card">
                  <span className="home-feature-icon"><Icon name="plus" size={22} /></span>
                  <h2>ADD TRANSACTION</h2>
                  <p>Quickly record your income and expenses to keep your finances up to date.</p>
                  <button className="button button-primary" type="button" onClick={() => openAddTransaction()}>
                    Add transaction
                  </button>
                </article>
                <article className="panel home-feature-card smart-spend-intro-card">
                  <p className="section-kicker">YOUR SALARY, WITH A PLAN</p>
                  <h2>TRACKAA SMART SPEND</h2>
                  <h3>Make your salary last until payday.</h3>
                  <p>Trackaa Smart Spend helps you plan your monthly salary, allocate money to your financial commitments and intelligently distribute your available spending money across the remaining days until your next payday.</p>
                  <ul>
                    <li>Plan your salary and monthly budget.</li>
                    <li>Get personalised daily and weekly spending recommendations.</li>
                    <li>Monitor your spending and make your money last until payday.</li>
                  </ul>
                  <a className="button button-primary" href="#smart-spend" onClick={() => setActiveSection('Smart Spend')}>
                    Explore Smart Spend
                  </a>
                </article>
              </section>
            </>
          ) : (
            <section className="page-heading" id={activeSection === 'Smart Spend' ? undefined : activeSection.toLowerCase().replace(' ', '-')}>
              <p className="section-kicker">{activeSection === 'Smart Spend' ? 'YOUR SALARY, WITH A PLAN' : 'YOUR TRACKAA WORKSPACE'}</p>
              <h1>{activeSection === 'Analytics' ? 'Your financial picture' : activeSection === 'Transactions' ? 'Transaction history' : activeSection === 'Budget' ? 'Plan your money' : activeSection === 'Profile' ? 'Your account' : 'Trackaa Smart Spend'}</h1>
              <p>{activeSection === 'Analytics'
                ? 'Explore your spending patterns, budgets and financial insights.'
                : activeSection === 'Transactions'
                  ? 'Review your recorded income, expenses and savings.'
                  : activeSection === 'Budget'
                    ? 'Manage your monthly income, category budgets and commitments.'
                    : activeSection === 'Profile'
                      ? 'View your account details and manage your current session.'
                      : 'Make your salary last until payday.'}</p>
              {activeSection === 'Smart Spend' && <a className="smart-spend-back-link" href="#home">← Back to Home</a>}
            </section>
          )}

          {activeSection === 'Smart Spend' && (
            <>
              <SafeToSpendCard
                session={session}
                refreshToken={safeToSpendRefreshToken}
                monthlyBudgetSummary={monthlyBudgetSummary}
                monthlyIncome={monthlyIncome}
                monthlyExpenses={monthlyExpenses}
                monthlySavings={monthlySavings}
                monthlyDataReady={monthlyDataReady}
                monthlyError={dataError}
                commitmentReservations={commitmentReservations}
                commitmentReservationsReady={commitmentReservationsReady}
                commitmentReservationsError={commitmentReservationsError}
                onSafeToSpendChange={handleSafeToSpendChange}
                showBalance={showBalance}
                onToggleBalance={() => setShowBalance((visible) => !visible)}
              />
              <SmartSpend
                session={session}
                safeToSpend={safeToSpendCalculation?.safeToSpend ?? null}
                transactions={spendingHistory}
                transactionError={spendingHistoryError}
                budgets={smartSpendBudgets}
                budgetMonth={currentMonthInLagos(today)}
                reservations={commitmentPlanningReservations}
              />
            </>
          )}

          {activeSection === 'Analytics' && <section className="overview-grid" aria-label="Monthly financial overview">
            <article className="metric-card">
              <div className="metric-top">
                <span className="metric-icon income-icon"><Icon name="arrow-down-left" size={18} /></span>
                <span className="metric-trend positive">{monthlyDataReady ? `${monthlyTransactions.filter((transaction) => transaction.direction === 'income').length} entries` : '—'}</span>
              </div>
              <p className="metric-label">Salary / income <span>THIS MONTH</span></p>
              <p className="metric-amount">{monthlyDataReady ? money(monthlyIncome) : '—'}</p>
            </article>
            <article className="metric-card">
              <div className="metric-top">
                <span className="metric-icon"><Icon name="pie" size={18} /></span>
                <span className="metric-trend">{monthlyDataReady ? `${monthlyBudgetSummary.lines.length} categories` : '—'}</span>
              </div>
              <p className="metric-label">Total budgeted <span>THIS MONTH</span></p>
              <p className="metric-amount">{monthlyDataReady ? money(monthlyBudget) : '—'}</p>
            </article>
            <article className="metric-card">
              <div className="metric-top">
                <span className="metric-icon expense-icon"><Icon name="arrow-up-right" size={18} /></span>
                <span className="metric-trend negative">{monthlyDataReady ? `${monthlyTransactions.filter((transaction) => transaction.direction === 'expense').length} entries` : '—'}</span>
              </div>
              <p className="metric-label">Total spent <span>THIS MONTH</span></p>
              <p className="metric-amount">{monthlyDataReady ? money(monthlyExpenses) : '—'}</p>
            </article>
            <article className="metric-card">
              <div className="metric-top">
                <span className="metric-icon"><Icon name="check" size={18} /></span>
                <span className="metric-trend positive">Net across categories</span>
              </div>
              <p className="metric-label">Budget remaining <span>THIS MONTH</span></p>
              <p className="metric-amount">{monthlyDataReady ? money(budgetRemaining) : '—'}</p>
            </article>
          </section>}

          {(activeSection === 'Budget' || activeSection === 'Analytics') && <section className={`middle-grid ${activeSection === 'Budget' ? 'budget-page-grid' : 'analytics-page-grid'}`}>
            {activeSection === 'Budget' && <article className="panel budget-panel">
              <div className="panel-heading">
                <div><p className="section-kicker">STAY ON TRACK</p><h2>Monthly budget</h2></div>
                <button className="manage-categories-button" onClick={() => {
                  setBudgetCategoryId(expenseCategories[0]?.id ?? '')
                  setBudgetError('')
                  setBudgetNotice('')
                  setShowBudgetForm(true)
                }}>Create Budget</button>
              </div>
              <div className="budget-main">
                <div className="budget-copy"><span>Spent in budgeted categories</span><strong>{monthlyDataReady ? money(budgetSpent) : '—'}</strong></div>
                <div className="budget-total">of <strong>{monthlyDataReady && monthlyBudget > 0 ? money(monthlyBudget) : 'No budget set'}</strong></div>
              </div>
              <div className="progress-track" role="progressbar" aria-label="Spending in budgeted categories compared with their monthly budgets" aria-valuenow={Math.round(budgetProgress)} aria-valuemin={0} aria-valuemax={100}>
                <div className="progress-fill" style={{ width: `${monthlyDataReady ? budgetProgress : 0}%` }} />
              </div>
              <div className="budget-footer">
                <span><span className="legend-dot green-dot" /> {monthlyDataReady ? monthlyBudget > 0 ? `${Math.round(budgetProgress)}% of allocations spent in budgeted categories` : 'No active category budgets' : 'Loading budget status…'}</span>
                {monthlyDataReady && monthlyBudget > 0 && <span>{money(monthlyBudgetSummary.unspentAllocations)} remains set aside in individual budgets</span>}
              </div>
              {monthlyDataReady && monthlyBudget === 0 && monthlyExpenses > 0 && (
                <p className="budget-warning budget-warning-approaching" role="status">
                  {money(monthlyExpenses)} in ordinary expenses has no active category budget allocation.
                </p>
              )}
              {monthlyDataReady && monthlyBudget > 0 && overallBudgetExcess > 0 && (
                <p className="budget-warning budget-warning-exceeded" role="alert">
                  Overall spending is {preciseMoney(overallBudgetExcess)} above all active category budgets.
                </p>
              )}
              {monthlyDataReady && spendingOutsideBudgetedCategories > 0 && monthlyBudget > 0 && (
                <p className="budget-warning budget-warning-approaching" role="status">
                  {money(spendingOutsideBudgetedCategories)} of ordinary expenses is outside categories with a monthly budget.
                </p>
              )}
              {budgetWarnings.length > 0 && (
                <div className="budget-warnings" aria-live="polite">
                  {budgetWarnings.map((warning) => {
                    if (warning.status === 'exceeded') {
                      return (
                        <p className="budget-warning budget-warning-exceeded" key={warning.resolvedCategoryId} role="alert">
                          <strong>Budget exceeded</strong> — {warning.category} is {preciseMoney(warning.excess)} over budget.
                        </p>
                      )
                    }
                    if (warning.status === 'reached') {
                      return (
                        <p className="budget-warning budget-warning-reached" key={warning.resolvedCategoryId} role="status">
                          {warning.category} monthly budget reached.
                        </p>
                      )
                    }
                    return (
                      <p className="budget-warning budget-warning-approaching" key={warning.resolvedCategoryId} role="status">
                        Approaching limit — {warning.category} is at {Math.round(warning.percentage)}% of its monthly budget.
                      </p>
                    )
                  })}
                </div>
              )}
              {budgetNotice && <p className="budget-success" role="status">{budgetNotice}</p>}
              <div className="budget-note"><span className="note-icon">✳</span><span>Budget amounts are set aside from Safe-to-Spend; expenses are counted once, including linked commitment payments.</span></div>
            </article>}

            {activeSection === 'Analytics' && <article className="panel breakdown-panel">
              <div className="panel-heading">
                <div><p className="section-kicker">WHERE IT GOES</p><h2>Spending breakdown</h2></div>
                <div className="category-panel-actions">
                  <button className="manage-categories-button" onClick={() => setShowCategoryManager(true)}>Manage categories</button>
                  <span className="period-select">This month</span>
                </div>
              </div>
              <div className="breakdown-content">
                <div className="donut-wrap">
                  <div className="donut-chart" style={{ background: categoryTotal > 0 ? `conic-gradient(${categoriesWithSpending.map((item, index) => {
                    const colors: Record<string, string> = { lime: '#a6d260', blue: '#80b4c3', purple: '#aa9ad6', orange: '#e8b47d', pink: '#d68bb0', mint: '#85bf91', peach: '#e8b47d' }
                    const previous = categoriesWithSpending.slice(0, index).reduce((total, itemBefore) => total + itemBefore.amount, 0)
                    const start = categoryTotal > 0 ? (previous / categoryTotal) * 100 : 0
                    const end = categoryTotal > 0 ? ((previous + item.amount) / categoryTotal) * 100 : 100
                    return `${colors[item.color] ?? colors.lime} ${start}% ${end}%`
                  }).join(', ')})` : '#edf0e9' }}><div className="donut-center"><strong>₦{new Intl.NumberFormat('en-NG', { notation: 'compact', maximumFractionDigits: 0 }).format(monthlyExpenses)}</strong><span>Total spent</span></div></div>
                </div>
                <div className="category-list">
                  {categoriesWithSpending.slice(0, 4).map((item) => (
                    <div className="category-row" key={item.id}>
                      <span className={`category-icon category-${item.color}`}><Icon name={iconForCategory(item.group_name)} size={16} /></span>
                      <span className="category-spend-info">
                        <span className="category-name">{item.name}</span>
                        {item.spending_limit !== null && (
                          <span className="category-limit-track" role="progressbar" aria-label={`${item.name} spending limit used`} aria-valuenow={Math.min(Math.round((item.amount / item.spending_limit) * 100), 100)} aria-valuemin={0} aria-valuemax={100}>
                            <span className={item.amount > item.spending_limit ? 'over-limit' : undefined} style={{ width: `${Math.min((item.amount / item.spending_limit) * 100, 100)}%` }} />
                          </span>
                        )}
                      </span>
                      <strong>{money(item.amount)}</strong>
                    </div>
                  ))}
                  {!dataLoading && categoriesWithSpending.length === 0 && <span className="category-empty">Your category totals will appear after you record expenses.</span>}
                </div>
              </div>
            </article>}
          </section>}

          {activeSection === 'Budget' && <section className="overview-grid budget-overview-grid" aria-label="Monthly salary and budget overview">
            <article className="metric-card">
              <div className="metric-top"><span className="metric-icon income-icon"><Icon name="arrow-down-left" size={18} /></span></div>
              <p className="metric-label">Salary / income <span>THIS MONTH</span></p>
              <p className="metric-amount">{monthlyDataReady ? money(monthlyIncome) : '—'}</p>
              <button className="manage-categories-button" type="button" onClick={() => openAddTransaction('income')}>Add income</button>
            </article>
            <article className="metric-card">
              <div className="metric-top"><span className="metric-icon"><Icon name="pie" size={18} /></span></div>
              <p className="metric-label">Total budgeted <span>THIS MONTH</span></p>
              <p className="metric-amount">{monthlyDataReady ? money(monthlyBudget) : '—'}</p>
              <button className="manage-categories-button" type="button" onClick={() => {
                setBudgetCategoryId(expenseCategories[0]?.id ?? '')
                setBudgetError('')
                setBudgetNotice('')
                setShowBudgetForm(true)
              }}>Create budget</button>
            </article>
            <article className="metric-card">
              <div className="metric-top"><span className="metric-icon"><Icon name="check" size={18} /></span></div>
              <p className="metric-label">Savings contributions <span>THIS MONTH</span></p>
              <p className="metric-amount">{monthlyDataReady ? money(monthlySavings) : '—'}</p>
              <button className="manage-categories-button" type="button" onClick={() => openAddTransaction('savings')}>Add savings</button>
            </article>
            <article className="metric-card">
              <div className="metric-top"><span className="metric-icon"><Icon name="check" size={18} /></span></div>
              <p className="metric-label">Remaining budget <span>THIS MONTH</span></p>
              <p className="metric-amount">{monthlyDataReady ? money(budgetRemaining) : '—'}</p>
              <button className="manage-categories-button" type="button" onClick={() => setShowCategoryManager(true)}>Manage categories</button>
            </article>
          </section>}

          {activeSection === 'Budget' && <section className="panel monthly-budgets-panel" aria-labelledby="monthly-budgets-title">
            <div className="panel-heading">
              <div><p className="section-kicker">PLAN AND TRACK</p><h2 id="monthly-budgets-title">Your Monthly Budgets</h2></div>
              <span className={`overall-budget-status${overallBudgetExcess > 0 ? ' is-over' : ''}`} role="status">
                {!monthlyDataReady
                  ? dataError ? 'Overall status unavailable' : 'Loading overall status…'
                  : monthlyBudgetSummary.lines.length === 0
                    ? 'No active budgets'
                    : overallBudgetExcess > 0
                      ? `${preciseMoney(overallBudgetExcess)} over total allocations`
                      : 'Overall spending is within total allocations'}
              </span>
            </div>
            {!monthlyDataReady ? (
              <p className="monthly-budgets-empty">
                {dataError ? `Monthly budgets unavailable: ${dataError}` : 'Loading current-month budgets…'}
              </p>
            ) : monthlyBudgetSummary.lines.length === 0 ? (
              <p className="monthly-budgets-empty">There are no active category budgets for this month. Create a budget to track how much is left in each category.</p>
            ) : (
              <div className="monthly-budget-list">
                {monthlyBudgetSummary.lines.map((line) => {
                  const progress = Math.min(Math.max(line.percentage, 0), 100)
                  const statusLabel = line.status === 'exceeded'
                    ? `${preciseMoney(line.excess)} over budget`
                    : line.status === 'reached'
                      ? 'Budget limit reached'
                      : line.status === 'approaching'
                        ? 'Approaching budget limit'
                        : 'On track'
                  return (
                    <article className={`monthly-budget-row status-${line.status}`} key={line.resolvedCategoryId}>
                      <div className="monthly-budget-row-heading">
                        <div>
                          <h3>{line.category}</h3>
                          <span>{Math.round(line.percentage)}% consumed · {statusLabel}</span>
                        </div>
                        <strong>{line.status === 'exceeded' ? `${preciseMoney(line.excess)} over` : `${money(line.unspent)} remaining`}</strong>
                      </div>
                      <div className="monthly-budget-progress" role="progressbar" aria-label={`${line.category} budget consumed`} aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
                        <span style={{ width: `${progress}%` }} />
                      </div>
                      <dl className="monthly-budget-values">
                        <div><dt>Budget</dt><dd>{money(line.amount)}</dd></div>
                        <div><dt>Spent</dt><dd>{money(line.spent)}</dd></div>
                        <div><dt>Remaining</dt><dd>{line.remaining < 0 ? `−${preciseMoney(line.excess)}` : money(line.unspent)}</dd></div>
                      </dl>
                    </article>
                  )
                })}
              </div>
            )}
          </section>}

          {activeSection === 'Analytics' && <section className="panel insights-panel" aria-labelledby="insights-title">
            <div className="panel-heading">
              <div><p className="section-kicker">BASED ON YOUR RECORDS</p><h2 id="insights-title">TRACKAA Insights</h2></div>
            </div>
            {!monthlyDataReady ? (
              <p className="insights-empty">{dataError ? `Financial insights unavailable: ${dataError}` : 'Loading your financial insights…'}</p>
            ) : (
              <ul className="insights-list">
                {monthlyBudgetSummary.lines.filter((line) => line.status === 'exceeded').map((line) => (
                  <li className="insight-item insight-warning" key={`exceeded-${line.resolvedCategoryId}`}>
                    <strong>{line.category} is over budget</strong>
                    <span>You have spent {preciseMoney(line.excess)} more than its monthly budget.</span>
                  </li>
                ))}
                {monthlyBudgetSummary.lines.filter((line) => line.status === 'approaching' || line.status === 'reached').map((line) => (
                  <li className="insight-item" key={`approaching-${line.resolvedCategoryId}`}>
                    <strong>{line.category} is {line.status === 'reached' ? 'at its limit' : 'approaching its limit'}</strong>
                    <span>{Math.round(line.percentage)}% used; {money(line.unspent)} remains in this budget.</span>
                  </li>
                ))}
                {monthlyBudgetSummary.lines.length > 0 && budgetWarnings.length === 0 && (
                  <li className="insight-item">
                    <strong>Your budgets are on track</strong>
                    <span>{money(budgetRemaining)} remains across active monthly budgets.</span>
                  </li>
                )}
                {monthlyBudgetSummary.lines.length === 0 && monthlyExpenses > 0 && (
                  <li className="insight-item">
                    <strong>Your spending is not covered by active budgets</strong>
                    <span>You have recorded {money(monthlyExpenses)} in ordinary expenses this month without category budget allocations.</span>
                  </li>
                )}
                {safeToSpendCalculation && safeToSpendCalculation.safeToSpend > 0 && (
                  <li className="insight-item">
                    <strong>{money(safeToSpendCalculation.safeToSpend)} is unallocated</strong>
                    <span>This is available after your remaining budgets and outstanding commitments are accounted for.</span>
                  </li>
                )}
                {safeToSpendCalculation && safeToSpendCalculation.safeToSpend < 0 && (
                  <li className="insight-item insight-warning">
                    <strong>Your tracked spending is above available money</strong>
                    <span>You are short by {money(Math.abs(safeToSpendCalculation.safeToSpend))} after budgets and commitments.</span>
                  </li>
                )}
                {commitmentsDueSoon.map((reservation) => (
                  <li className="insight-item" key={`due-${reservation.categoryId ?? reservation.categoryName}-${reservation.dueOn}`}>
                    <strong>{reservation.categoryName} commitment due {new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short' }).format(new Date(`${reservation.dueOn}T12:00:00+01:00`))}</strong>
                    <span>{money(reservation.amount)} remains reserved for this payment.</span>
                  </li>
                ))}
                {commitmentsOverdue.map((reservation) => (
                  <li className="insight-item insight-warning" key={`overdue-${reservation.categoryId ?? reservation.categoryName}-${reservation.dueOn}`}>
                    <strong>{reservation.categoryName} commitment is overdue</strong>
                    <span>{money(reservation.amount)} remains reserved from its due date of {new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short' }).format(new Date(`${reservation.dueOn}T12:00:00+01:00`))}.</span>
                  </li>
                ))}
                {monthlyBudgetSummary.lines.length === 0 && monthlyExpenses === 0 && monthlyIncome === 0 && commitmentReservations.length === 0 && !safeToSpendCalculation && (
                  <li className="insights-empty">Insights will appear as you record income, expenses, budgets, or commitments.</li>
                )}
              </ul>
            )}
          </section>}

          <div hidden={activeSection !== 'Budget'}>
            <CommitmentsSection
              session={session}
              categories={categories}
              onChange={() => setSafeToSpendRefreshToken((token) => token + 1)}
              onReservationsChange={handleCommitmentReservationsChange}
              onPlanningReservationsChange={handleCommitmentPlanningReservationsChange}
              onReservationsError={handleCommitmentReservationsError}
            />
          </div>

          {activeSection !== 'Home' && dataError && <p className="dashboard-data-error" role="alert">Could not load or save your financial data: {dataError}</p>}
          {activeSection !== 'Home' && dataLoading && <p className="dashboard-data-status">Loading your transactions and categories…</p>}

          {activeSection === 'Transactions' && receiptCaptures.length > 0 && (
            <section className="panel receipt-inbox">
              <div className="panel-heading">
                <div><p className="section-kicker">REVIEW BEFORE SAVING</p><h2>Receipt inbox <span className="receipt-count">{receiptCaptures.length}</span></h2></div>
                <button className="manage-categories-button" onClick={() => setShowReceiptCapture(true)}>Add receipt</button>
              </div>
              <p className="receipt-inbox-note">Images are private. Trackaa does not extract details yet; enter and confirm the transaction yourself.</p>
              <div className="receipt-inbox-list">
                {receiptCaptures.map((capture) => (
                  <div className="receipt-inbox-row" key={capture.id}>
                    <span><strong>{capture.original_name}</strong><small>Pending review · {formatTransactionDate(capture.created_at)}</small></span>
                    <button onClick={() => void reviewReceipt(capture)}>Review</button>
                    <button onClick={() => void removeReceipt(capture)}>Delete image</button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {activeSection === 'Transactions' && <section className="panel transactions-panel">
            <div className="panel-heading transactions-heading">
              <div><p className="section-kicker">YOUR COMPLETE ACTIVITY</p><h2>Transactions</h2></div>
              <label className="transaction-filter">Show
                <select value={transactionFilter} onChange={(event) => {
                  setTransactionFilter(transactionFilterFromValue(event.target.value))
                  setTransactionsShown(50)
                }}>
                  <option value="all">All activity</option>
                  <option value="income">Income</option>
                  <option value="expense">Expenses</option>
                  <option value="savings">Savings</option>
                </select>
              </label>
            </div>
            <div className="transaction-table">
              <div className="table-header"><span>TRANSACTION</span><span>CATEGORY</span><span>DATE</span><span className="amount-heading">AMOUNT</span></div>
              {visibleTransactions.slice(0, transactionsShown).map((transaction) => (
                <div className="transaction-row" key={transaction.id}>
                  <span className={`transaction-icon transaction-${transaction.color}`}><Icon name={transaction.icon} size={18} /></span>
                  <div className="transaction-name"><strong>{transaction.name}</strong><span>{transaction.direction === 'income' ? 'Received' : transaction.direction === 'savings' ? 'Savings contribution' : 'Payment'}</span></div>
                  {transaction.direction === 'expense' && transaction.categoryId && activeCategories.some((item) => item.id === transaction.categoryId) ? (
                    <select className="transaction-category-select" aria-label={`Category for ${transaction.name}`} value={transaction.categoryId} onChange={(event) => void changeTransactionCategory(transaction.id, event.target.value)}>
                      {expenseCategories.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
                    </select>
                  ) : <span className="transaction-category">{transaction.category}</span>}
                  <span className="transaction-date">{transaction.date}</span>
                  <strong className={`transaction-amount ${transaction.direction === 'income' ? 'income-amount' : transaction.direction === 'savings' ? 'savings-amount' : ''}`}>{transaction.direction === 'income' ? '+' : '−'}{money(transaction.amount)}</strong>
                </div>
              ))}
              {!dataLoading && visibleTransactions.length === 0 && <p className="transaction-empty">{transactions.length === 0 ? 'No transactions have been recorded yet. Add your first income or expense to get started.' : 'No transactions match this filter.'}</p>}
            </div>
            {transactionsShown < visibleTransactions.length && <button className="button button-secondary transaction-load-more" type="button" onClick={() => setTransactionsShown((count) => count + 50)}>Load more transactions</button>}
          </section>}

          {activeSection === 'Profile' && <section className="profile-section" aria-labelledby="profile-title">
            <div className="profile-heading">
              <p className="section-kicker">YOUR ACCOUNT</p>
              <h2 id="profile-title">Profile</h2>
              <p>View your account details and manage your current session.</p>
            </div>
            <div className="panel profile-card">
              <div className="profile-identity">
                <div className="avatar profile-avatar" aria-hidden="true">{initials}</div>
                <div>
                  <h3>{userName}</h3>
                  <span className={`profile-account-type${isGuest ? ' is-guest' : ''}`}>
                    {isGuest ? 'Guest account' : 'Registered account'}
                  </span>
                </div>
              </div>
              <dl className="profile-details">
                <div>
                  <dt>Name</dt>
                  <dd>{userName}</dd>
                </div>
                <div>
                  <dt>Email</dt>
                  <dd>{session.user.email || 'No email address is associated with this account.'}</dd>
                </div>
                <div>
                  <dt>Account type</dt>
                  <dd>{isGuest ? 'Guest' : 'Registered'}</dd>
                </div>
              </dl>
              {accountError && <p className="account-error profile-error" role="alert">{accountError}</p>}
              <div className="profile-actions">
                <button className="button button-primary profile-logout" type="button" disabled={signingOut} onClick={() => void handleSignOut()}>
                  {signingOut ? 'Logging out…' : 'Log out'}
                </button>
              </div>
            </div>
          </section>}

          {activeSection !== 'Home' && <footer className="dashboard-footer">
            <span>Made for your money, made for you.</span>
            <span className="sample-note"><span className="sample-dot" /> Figures reflect transactions saved to your account</span>
          </footer>}
        </main>
      </div>

      <div className="mobile-nav">{nav}</div>

      {showAddExpense && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAddExpense(false) }}>
          <section className="expense-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
            <div className="modal-heading">
              <div><p className="section-kicker">KEEP YOUR TRACKING UP TO DATE</p><h2 id="modal-title">{receiptToReview ? 'Review receipt details' : 'Add a transaction'}</h2></div>
              <button className="icon-button close-button" aria-label="Close dialog" onClick={() => setShowAddExpense(false)}><Icon name="close" size={20} /></button>
            </div>
            {receiptToReview && (
              <div className="receipt-review-image">
                <img src={receiptPreview} alt={`Private receipt image: ${receiptToReview.original_name}`} />
                <p>Manual review required. No financial details have been extracted from this image.</p>
              </div>
            )}
            <div className="entry-type-switch" aria-label="Transaction type">
              <button type="button" className={entryType === 'expense' ? 'selected' : ''} onClick={() => { setEntryType('expense'); setCategoryId(expenseCategories[0]?.id ?? '') }}>Expense</button>
              <button type="button" className={entryType === 'income' ? 'selected' : ''} onClick={() => { setEntryType('income'); setCategoryId('') }}>{receiptToReview ? 'Income candidate' : 'Income · salary'}</button>
              <button type="button" className={entryType === 'savings' ? 'selected' : ''} onClick={() => { setEntryType('savings'); setCategoryId(savingsCategory?.id ?? '') }}>Savings</button>
            </div>
            <form onSubmit={receiptToReview ? confirmReceipt : addExpense}>
              <label className="form-label" htmlFor="expense-description">Description</label>
              <input id="expense-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={120} placeholder={entryType === 'income' ? 'e.g. Monthly salary' : entryType === 'savings' ? 'e.g. Monthly savings contribution' : 'What was this expense for?'} required />
              <label className="form-label" htmlFor="expense-amount">Amount</label>
              <div className="amount-input-wrap"><span>₦</span><input id="expense-amount" autoFocus type="number" min="1" step="1" required placeholder="0" value={amount} onChange={(event) => setAmount(event.target.value)} /></div>
              {entryType !== 'income' && (
                <>
                  <label className="form-label" htmlFor="expense-category">{entryType === 'savings' ? 'Savings category' : 'Category'}</label>
                  <select id="expense-category" value={selectedCategoryId} onChange={(event) => setCategoryId(event.target.value)} required disabled={entryCategories.length === 0}>
                    {entryCategories.map((item) => <option key={item.id} value={item.id}>{item.group_name} · {item.name}</option>)}
                  </select>
                  {entryType === 'expense' && <button className="inline-category-link" type="button" onClick={() => { setShowAddExpense(false); setShowCategoryManager(true) }}>Can’t find a category? Create your own</button>}
                  {entryCategories.length === 0 && <p className="category-empty">{entryType === 'savings' ? 'The Savings category is unavailable. Apply the latest category migration.' : 'No active expense categories. Restore or add one using Manage categories.'}</p>}
                </>
              )}
              <label className="form-label" htmlFor="expense-date">Date and time</label>
              <input id="expense-date" type="datetime-local" value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} required />
              <button className="button button-primary modal-submit" type="submit" disabled={dataLoading || (entryType !== 'income' && entryCategories.length === 0)}><Icon name="plus" size={18} /> {receiptToReview ? 'Confirm and save transaction' : entryType === 'savings' ? 'Save contribution' : `Save ${entryType}`}</button>
              {receiptToReview && <button className="receipt-reject-button" type="button" onClick={() => void rejectReceipt(receiptToReview)}>Reject image as not a transaction</button>}
            </form>
          </section>
        </div>
      )}
      {showBudgetForm && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !budgetSaving) setShowBudgetForm(false) }}>
          <section className="expense-modal budget-create-modal" role="dialog" aria-modal="true" aria-labelledby="budget-create-title">
            <div className="modal-heading">
              <div><p className="section-kicker">PLAN YOUR SPENDING</p><h2 id="budget-create-title">Create monthly budget</h2></div>
              <button className="icon-button close-button" aria-label="Close budget form" disabled={budgetSaving} onClick={() => setShowBudgetForm(false)}><Icon name="close" size={20} /></button>
            </div>
            <form onSubmit={createBudget}>
              <label className="form-label" htmlFor="budget-amount">Budget amount</label>
              <div className="amount-input-wrap"><span>₦</span><input id="budget-amount" autoFocus type="number" min="0.01" step="0.01" required placeholder="0.00" value={budgetAmount} onChange={(event) => setBudgetAmount(event.target.value)} /></div>
              <label className="form-label" htmlFor="budget-category">Category</label>
              <select id="budget-category" value={budgetCategoryId} onChange={(event) => setBudgetCategoryId(event.target.value)} required disabled={expenseCategories.length === 0}>
                <option value="" disabled>Select a category</option>
                {expenseCategories.map((item) => <option key={item.id} value={item.id}>{item.group_name} · {item.name}</option>)}
              </select>
              {expenseCategories.length === 0 && <p className="category-empty">No active expense categories. Add or restore one before creating a budget.</p>}
              <label className="form-label" htmlFor="budget-month">Budget month</label>
              <input id="budget-month" type="month" value={budgetMonth} onChange={(event) => setBudgetMonth(event.target.value)} required />
              {budgetError && <p className="budget-form-error" role="alert">{budgetError}</p>}
              <button className="button button-primary modal-submit" type="submit" disabled={budgetSaving || expenseCategories.length === 0}>{budgetSaving ? 'Saving budget…' : 'Save budget'}</button>
            </form>
          </section>
        </div>
      )}
      {showReceiptCapture && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowReceiptCapture(false) }}>
          <section className="expense-modal capture-modal" role="dialog" aria-modal="true" aria-labelledby="capture-title">
            <div className="modal-heading">
              <div><p className="section-kicker">PRIVATE RECEIPT STORAGE</p><h2 id="capture-title">Capture a receipt</h2></div>
              <button className="icon-button close-button" aria-label="Close receipt capture" onClick={() => setShowReceiptCapture(false)}><Icon name="close" size={20} /></button>
            </div>
            <p className="capture-explainer">Take a photo or choose a screenshot. The image is stored privately and kept pending until you review it.</p>
            <label className="receipt-file-picker">
              <Icon name="plus" size={20} />
              <strong>{receiptBusy ? 'Uploading securely…' : 'Take photo or choose image'}</strong>
              <span>JPG, PNG, or WebP · up to 10 MB</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                disabled={receiptBusy}
                onChange={(event) => {
                  void uploadReceipt(event.currentTarget.files?.[0])
                  event.currentTarget.value = ''
                }}
              />
            </label>
            <p className="capture-warning">Automatic extraction is not configured. You’ll enter the amount, date, and category manually before saving.</p>
          </section>
        </div>
      )}
      {showCategoryManager && (
        <CategoryManager
          session={session}
          onClose={() => setShowCategoryManager(false)}
          onCategoriesChange={updateManagedCategories}
        />
      )}
    </div>
  )
}

const authPaths: Record<AuthView, string> = {
  welcome: '/',
  login: '/login',
  signup: '/signup',
  guest: '/guest',
  'forgot-password': '/forgot-password',
  'reset-password': '/reset-password',
  upgrade: '/upgrade',
}

function viewFromPath(path: string): AuthView {
  const entry = Object.entries(authPaths).find(([, route]) => route === path)
  return entry ? (entry[0] as AuthView) : 'welcome'
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [authError, setAuthError] = useState('')
  const [path, setPath] = useState(() => window.location.pathname)
  const view = viewFromPath(path)

  function navigate(nextView: AuthView, replace = false) {
    const nextPath = authPaths[nextView]
    if (window.location.pathname !== nextPath) {
      window.history[replace ? 'replaceState' : 'pushState']({}, '', nextPath)
    }
    setPath(nextPath)
  }

  useEffect(() => {
    const handlePopState = () => setPath(window.location.pathname)
    window.addEventListener('popstate', handlePopState)

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession)
      setAuthReady(true)
      if (event === 'PASSWORD_RECOVERY') {
        window.history.replaceState({}, '', authPaths['reset-password'])
        setPath(authPaths['reset-password'])
      }
    })

    let active = true
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) {
        setAuthError(`Could not restore your session: ${error.message}`)
      } else {
        setSession(data.session)
      }
      setAuthReady(true)
    }).catch((error: unknown) => {
      if (!active) return
      setAuthError(error instanceof Error ? `Could not restore your session: ${error.message}` : 'Could not restore your session.')
      setAuthReady(true)
    })

    return () => {
      active = false
      window.removeEventListener('popstate', handlePopState)
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!authReady) return
    if (session) {
      const isGuest = session.user.is_anonymous === true
      if (path === '/reset-password') return
      if (path === '/upgrade' && isGuest) return
      if (path !== '/dashboard') {
        window.history.replaceState({}, '', '/dashboard')
      }
    } else if (path === '/dashboard' || path === '/upgrade') {
      window.history.replaceState({}, '', '/')
    }
  }, [authReady, session, path])

  async function signOut() {
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) throw error
  }

  if (!authReady) {
    return (
      <main className="auth-loading">
        <img src="/trackaa-logo.png" alt="TRACKAA logo" />
        <p>{authError || 'Loading your secure session…'}</p>
        {authError && <button className="auth-retry" onClick={() => window.location.reload()}>Try again</button>}
      </main>
    )
  }

  if (authError) {
    return (
      <main className="auth-loading">
        <img src="/trackaa-logo.png" alt="TRACKAA logo" />
        <p role="alert">{authError}</p>
        <button className="auth-retry" onClick={() => window.location.reload()}>Try again</button>
      </main>
    )
  }

  if (session && path !== '/reset-password' && !(path === '/upgrade' && session.user.is_anonymous === true)) {
    return <Dashboard session={session} onSignOut={signOut} onUpgrade={() => navigate('upgrade')} />
  }

  if (session && path === '/upgrade' && session.user.is_anonymous === true) {
    return <AuthScreen view="upgrade" hasSession onNavigate={navigate} />
  }

  if (path === '/reset-password') {
    return <AuthScreen view="reset-password" hasSession={Boolean(session)} onNavigate={navigate} />
  }

  return <AuthScreen view={view} hasSession={Boolean(session)} onNavigate={navigate} />
}

export default App
