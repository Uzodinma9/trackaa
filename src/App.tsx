import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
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
  type MonthlyBudgetLine,
  type SafeToSpendCalculation,
} from './financials'
import type { SmartSpendTransaction } from './smartSpendModel'
import { getDiscretionarySpendByDate } from './smartSpendModel'
import { loadReminderState, saveReminderState, shouldShowInstallPrompt } from './reminders'
import { betaFeatureFlags } from './featureFlags'
import { initializeAnalytics, trackEvent } from './analytics'
import { supabase } from './lib/supabase'
import { ScanExpense } from './scan/ScanExpense'
import { ScanBudget, type ScannedBudgetProposal } from './scan/ScanBudget'
import type { ScanCategory, ScannedExpense } from './scan/expenseScanModel'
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

type EditableBudget = {
  id: string
  categoryId: string | null
  category: string
  amount: number
  periodStart: string
  periodEnd: string
}

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

type SmartSpendPreferenceSummary = {
  payday_day: number
  daily_allocations: Record<string, number>
  plan_start: string | null
  plan_end: string | null
  plan_start_balance: number | null
}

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

function formatNairaInput(value: string): string {
  const digits = value.replace(/[^\d]/g, '')
  if (!digits) return ''
  return new Intl.NumberFormat('en-NG', { maximumFractionDigits: 0 }).format(Number(digits))
}

function parseNairaInput(value: string): number {
  const parsed = Number(value.replace(/[^\d]/g, ''))
  return Number.isFinite(parsed) ? parsed : 0
}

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
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat('en-NG', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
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
  const safeSetupCheckSettled = useRef(false)
  const [today, setToday] = useState(() => new Date())
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [spendingHistory, setSpendingHistory] = useState<SmartSpendTransaction[]>([])
  const [smartSpendPreferences, setSmartSpendPreferences] = useState<SmartSpendPreferenceSummary>({
    payday_day: 1,
    daily_allocations: {},
    plan_start: null,
    plan_end: null,
    plan_start_balance: null,
  })
  const [spendingHistoryError, setSpendingHistoryError] = useState('')
  const [categories, setCategories] = useState<SpendingCategory[]>([])
  const [receiptCaptures, setReceiptCaptures] = useState<ReceiptCapture[]>([])
  const [dataLoading, setDataLoading] = useState(true)
  const [dataError, setDataError] = useState('')
  const [showAddExpense, setShowAddExpense] = useState(false)
  const [showExpenseScan, setShowExpenseScan] = useState(false)
  const [showBudgetScan, setShowBudgetScan] = useState(false)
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
  const [safeSetupExists, setSafeSetupExists] = useState(false)
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [onboardingStep, setOnboardingStep] = useState<1 | 2 | 3 | 4>(1)
  const [onboardingBusy, setOnboardingBusy] = useState(false)
  const [onboardingError, setOnboardingError] = useState('')
  const [openingBalanceInput, setOpeningBalanceInput] = useState('')
  const [onboardingPayday, setOnboardingPayday] = useState(25)
  const [onboardingWeekend, setOnboardingWeekend] = useState(1.35)
  const [onboardingBills, setOnboardingBills] = useState([
    { name: '', amount: '', dueDate: '', frequency: 'once' as 'once' | 'monthly' },
  ])
  const [onboardingRevealBalance, setOnboardingRevealBalance] = useState<number | null>(null)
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
  const [showQuickAdd, setShowQuickAdd] = useState(false)
  const [quickType, setQuickType] = useState<'expense' | 'income' | 'savings'>('expense')
  const [quickAmount, setQuickAmount] = useState('')
  const [quickCategoryId, setQuickCategoryId] = useState('')
  const [quickNote, setQuickNote] = useState('')
  const [showQuickNote, setShowQuickNote] = useState(false)
  const [quickDate, setQuickDate] = useState(() => currentDateTimeInputInLagos())
  const [showQuickDate, setShowQuickDate] = useState(false)
  const [showQuickMoreCategories, setShowQuickMoreCategories] = useState(false)
  const [quickSaving, setQuickSaving] = useState(false)
  const [quickError, setQuickError] = useState('')
  const [quickToast, setQuickToast] = useState<{ message: string; transactionId?: string; undoRow?: { description: string; category: string; category_id: string | null; amount: number; entry_type: 'expense' | 'income' | 'savings'; occurred_at: string }; undoBudgetRow?: EditableBudget } | null>(null)
  const [editableTransaction, setEditableTransaction] = useState<Transaction | null>(null)
  const [transactionEditAmount, setTransactionEditAmount] = useState('')
  const [transactionEditDescription, setTransactionEditDescription] = useState('')
  const [transactionEditCategoryId, setTransactionEditCategoryId] = useState('')
  const [transactionEditType, setTransactionEditType] = useState<Transaction['direction']>('expense')
  const [transactionEditDate, setTransactionEditDate] = useState('')
  const [transactionEditBusy, setTransactionEditBusy] = useState(false)
  const [transactionEditError, setTransactionEditError] = useState('')
  const [confirmTransactionDelete, setConfirmTransactionDelete] = useState(false)
  const [linkedTransaction, setLinkedTransaction] = useState(false)
  const [editableBudget, setEditableBudget] = useState<EditableBudget | null>(null)
  const [budgetEditAmount, setBudgetEditAmount] = useState('')
  const [budgetEditBusy, setBudgetEditBusy] = useState(false)
  const [budgetEditError, setBudgetEditError] = useState('')
  const [confirmBudgetDelete, setConfirmBudgetDelete] = useState(false)
  const [budgetRows, setBudgetRows] = useState<EditableBudget[]>([])
  const [reminderDismissedForToday, setReminderDismissedForToday] = useState(false)
  const [showInstallPrompt, setShowInstallPrompt] = useState(false)
  const [installPromptEvent, setInstallPromptEvent] = useState<BeforeInstallPromptEvent | null>(null)
  const [showGuestPrompt, setShowGuestPrompt] = useState(false)
  const [recapShareBalance, setRecapShareBalance] = useState(false)
  const [showFeedback, setShowFeedback] = useState(false)
  const [feedbackRating, setFeedbackRating] = useState(5)
  const [feedbackMessage, setFeedbackMessage] = useState('')
  const [feedbackBusy, setFeedbackBusy] = useState(false)
  const [feedbackNotice, setFeedbackNotice] = useState('')
  const [feedbackError, setFeedbackError] = useState('')
  const [showDeletionConfirm, setShowDeletionConfirm] = useState(false)
  const [deletionBusy, setDeletionBusy] = useState(false)
  const [deletionNotice, setDeletionNotice] = useState('')
  const [offline, setOffline] = useState(() => !window.navigator.onLine)

  const userName =
    typeof session.user.user_metadata?.full_name === 'string'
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
    try {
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
            .select('id,category_id,category,amount,period_start,period_end')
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
      setBudgetRows((budgetData ?? []).map((budget) => ({
      id: budget.id,
      categoryId: budget.category_id,
      category: budget.category,
      amount: Number(budget.amount),
      periodStart: budget.period_start,
      periodEnd: budget.period_end,
      })))
      setMonthlyBudgets((budgetData ?? []).map((budget) => ({
      categoryId: budget.category_id,
      category: budget.category,
      amount: Number(budget.amount),
      })))
      setMonthlyDataReady(true)
      setDataError('')
      setSafeToSpendRefreshToken((token) => token + 1)
      setDataLoading(false)
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not load your financial data.')
      setDataLoading(false)
    }
  }, [currentMonthRange?.end, currentMonthRange?.start, historyStart, monthlyStart, nextMonthStart, session.user.id])

  useEffect(() => {
    const timer = window.setTimeout(() => void loadDashboardData(), 0)
    return () => window.clearTimeout(timer)
  }, [loadDashboardData])

  useEffect(() => {
    if (!dataLoading) return
    const timer = window.setTimeout(() => {
      setDataError((current) => current || 'Loading your financial data timed out. You can continue and try again later.')
      setDataLoading(false)
    }, 8000)
    return () => window.clearTimeout(timer)
  }, [dataLoading])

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
    initializeAnalytics(session.user.id)
  }, [session.user.id])

  useEffect(() => {
    if (activeSection === 'Smart Spend') trackEvent('safe_to_spend_viewed')
  }, [activeSection])

  useEffect(() => {
    const handleOnline = () => setOffline(false)
    const handleOffline = () => setOffline(true)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  useEffect(() => {
    const reminderState = loadReminderState(session.user.id)
    const currentDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(today)
    setReminderDismissedForToday(reminderState.dismissedReminderDate === currentDate)
  }, [session.user.id, today])

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault()
      setInstallPromptEvent(event as BeforeInstallPromptEvent)
      const reminderState = loadReminderState(session.user.id)
      if (shouldShowInstallPrompt(reminderState)) setShowInstallPrompt(true)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall)
  }, [session.user.id])

  useEffect(() => {
    const reminderState = loadReminderState(session.user.id)
    const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent)
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches
    if (isIos && !isStandalone && shouldShowInstallPrompt(reminderState)) {
      setShowInstallPrompt(true)
    }
  }, [session.user.id])

  useEffect(() => {
    let active = true

    async function loadSmartSpendPreferences() {
      try {
        const { data, error } = await supabase
          .from('smart_spend_preferences')
          .select('payday_day,daily_allocations,plan_start,plan_end,plan_start_balance')
          .eq('user_id', session.user.id)
          .maybeSingle()
        if (!active || error) return

        const allocations = data?.daily_allocations && typeof data.daily_allocations === 'object' && !Array.isArray(data.daily_allocations)
          ? Object.fromEntries(
            Object.entries(data.daily_allocations).filter((entry): entry is [string, number] => {
              const [date, amount] = entry
              return /^\d{4}-\d{2}-\d{2}$/.test(date) && typeof amount === 'number' && Number.isFinite(amount) && amount >= 0
            }),
          )
          : {}

        setSmartSpendPreferences({
          payday_day: data?.payday_day ? Number(data.payday_day) : 1,
          daily_allocations: allocations,
          plan_start: data?.plan_start ?? null,
          plan_end: data?.plan_end ?? null,
          plan_start_balance: data?.plan_start_balance === null || data?.plan_start_balance === undefined
            ? null
            : Number(data.plan_start_balance),
        })
      } catch {
        // The dashboard can render without this optional summary.
      }
    }

    void loadSmartSpendPreferences()
    const channel = supabase
      .channel(`smart-spend-home-${session.user.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'smart_spend_preferences',
          filter: `user_id=eq.${session.user.id}`,
        },
        () => void loadSmartSpendPreferences(),
      )
      .subscribe()

    return () => {
      active = false
      void supabase.removeChannel(channel)
    }
  }, [session.user.id])

  useEffect(() => {
    const active = { current: true }
    safeSetupCheckSettled.current = false
    let timeout = 0

    async function checkSafeSetup() {
      try {
        const { data, error } = await supabase
          .from('safe_to_spend_setups')
          .select('setup_at')
          .eq('user_id', session.user.id)
          .maybeSingle()
        if (!active.current || safeSetupCheckSettled.current) return
        safeSetupCheckSettled.current = true
        window.clearTimeout(timeout)

        if (error) {
          setSafeSetupExists(false)
          setOnboardingError('We could not verify your previous setup. You can continue onboarding.')
          setShowOnboarding(true)
          return
        }

        const exists = Boolean(data)
        setSafeSetupExists(exists)
        if (exists) {
          trackEvent('opening_balance_set')
          setShowOnboarding(false)
          return
        }

        const progressKey = `trackaa-onboarding:${session.user.id}`
        let savedProgress: string | null = null
        try {
          savedProgress = window.localStorage.getItem(progressKey)
        } catch {
          savedProgress = null
        }
        if (savedProgress) {
          try {
            const parsed = JSON.parse(savedProgress) as {
              step?: 1 | 2 | 3 | 4
              openingBalance?: string
              payday?: number
              weekend?: number
            }
            if (parsed.step === 1 || parsed.step === 2 || parsed.step === 3 || parsed.step === 4) {
              setOnboardingStep(parsed.step)
            }
            if (typeof parsed.openingBalance === 'string') setOpeningBalanceInput(parsed.openingBalance)
            if (parsed.payday && parsed.payday >= 1 && parsed.payday <= 31) setOnboardingPayday(parsed.payday)
            if (typeof parsed.weekend === 'number' && parsed.weekend >= 1 && parsed.weekend <= 2) setOnboardingWeekend(parsed.weekend)
          } catch {
            try {
              window.localStorage.removeItem(progressKey)
            } catch {
              // Onboarding can continue without saved progress.
            }
          }
        }
        setOnboardingError('')
        setShowOnboarding(true)
      } catch {
        if (!active.current || safeSetupCheckSettled.current) return
        safeSetupCheckSettled.current = true
        window.clearTimeout(timeout)
        setSafeSetupExists(false)
        setOnboardingError('We could not verify your previous setup. You can continue onboarding.')
        setShowOnboarding(true)
      }
    }

    timeout = window.setTimeout(() => {
      if (!active.current || safeSetupCheckSettled.current) return
      safeSetupCheckSettled.current = true
      setSafeSetupExists(false)
      setOnboardingError('Setup verification timed out. You can continue onboarding.')
      setShowOnboarding(true)
    }, 8000)
    void checkSafeSetup()
    return () => {
      active.current = false
      window.clearTimeout(timeout)
    }
  }, [session.user.id])

  useEffect(() => {
    if (safeSetupExists) return
    const progressKey = `trackaa-onboarding:${session.user.id}`
    try {
      window.localStorage.setItem(progressKey, JSON.stringify({
        step: onboardingStep,
        openingBalance: openingBalanceInput,
        payday: onboardingPayday,
        weekend: onboardingWeekend,
      }))
    } catch {
      // Onboarding can proceed without local progress persistence.
    }
  }, [onboardingPayday, onboardingStep, onboardingWeekend, openingBalanceInput, safeSetupExists, session.user.id])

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
  const lagosHour = Number(new Intl.DateTimeFormat('en-NG', {
    timeZone: 'Africa/Lagos',
    hour: 'numeric',
    hourCycle: 'h23',
  }).format(today))
  const todaysTransactionCount = transactions.filter((transaction) => {
    const date = new Date(transaction.occurredAt)
    if (Number.isNaN(date.getTime())) return false
    const transactionDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date)
    return transactionDate === todayInLagos
  }).length
  const transactionDates = new Set(transactions.flatMap((transaction) => {
    const date = new Date(transaction.occurredAt)
    if (Number.isNaN(date.getTime())) return []
    return [new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date)]
  }))
  let streak = 0
  const streakCursor = new Date(`${todayInLagos}T00:00:00.000Z`)
  while (true) {
    const date = streakCursor.toISOString().slice(0, 10)
    if (!transactionDates.has(date)) break
    streak += 1
    streakCursor.setUTCDate(streakCursor.getUTCDate() - 1)
  }
  if (streak === 0) {
    const yesterdayCursor = new Date(`${todayInLagos}T00:00:00.000Z`)
    yesterdayCursor.setUTCDate(yesterdayCursor.getUTCDate() - 1)
    while (transactionDates.has(yesterdayCursor.toISOString().slice(0, 10))) {
      streak += 1
      yesterdayCursor.setUTCDate(yesterdayCursor.getUTCDate() - 1)
    }
  }
  const heroSafeToSpend = safeToSpendCalculation
    ? Math.max(safeToSpendCalculation.safeToSpend, 0)
    : null
  const acceptedPlanIsCurrent = Boolean(
    smartSpendPreferences.plan_start
    && smartSpendPreferences.plan_end
    && smartSpendPreferences.plan_end > todayInLagos
    && smartSpendPreferences.plan_start <= todayInLagos,
  )
  const todaysPlannedAllocation = acceptedPlanIsCurrent
    ? smartSpendPreferences.daily_allocations[todayInLagos] ?? 0
    : null
  const discretionarySpendByDate = getDiscretionarySpendByDate(
    spendingHistory,
    smartSpendBudgets,
    currentMonthInLagos(today),
  )
  const todaysDiscretionarySpend = discretionarySpendByDate[todayInLagos] ?? 0
  const todaysPlanProgress = todaysPlannedAllocation !== null && todaysPlannedAllocation > 0
    ? Math.min((todaysDiscretionarySpend / todaysPlannedAllocation) * 100, 100)
    : 0
  const todaysPlanIsOver = todaysPlannedAllocation !== null
    && todaysDiscretionarySpend > todaysPlannedAllocation
  const todaysPlanIsClose = todaysPlannedAllocation !== null
    && !todaysPlanIsOver
    && todaysDiscretionarySpend / todaysPlannedAllocation >= 0.8
  const paydayLabel = smartSpendPreferences.plan_end
    && smartSpendPreferences.plan_end >= todayInLagos
    ? smartSpendPreferences.plan_end
    : null
  const daysUntilPayday = paydayLabel
    ? Math.max(
      0,
      Math.round(
        (Date.parse(`${paydayLabel}T00:00:00.000Z`) - Date.parse(`${todayInLagos}T00:00:00.000Z`)) / 86_400_000,
      ),
    )
    : null
  const daysToPlanEnd = daysUntilPayday
  const showRecap = Boolean(
    paydayLabel
    && daysToPlanEnd !== null
    && daysToPlanEnd >= 0
    && daysToPlanEnd <= 2
  )
  const biggestCategory = [...categories]
    .filter((category) => category.amount > 0)
    .sort((left, right) => right.amount - left.amount)[0]
  const daysInPlan = Object.entries(discretionarySpendByDate).filter(([date, spent]) =>
    smartSpendPreferences.daily_allocations[date] !== undefined
    && spent <= (smartSpendPreferences.daily_allocations[date] ?? 0),
  ).length
  const upcomingCommitments = commitmentReservationsReady
    ? [...commitmentReservations]
      .filter((reservation) => reservation.dueOn >= todayInLagos)
      .sort((left, right) => left.dueOn.localeCompare(right.dueOn))
      .slice(0, 3)
    : []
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
  const mostUsedExpenseCategoryIds = [...transactions
    .filter((transaction) => transaction.direction === 'expense' && transaction.categoryId)
    .reduce((counts, transaction) => {
      const categoryId = transaction.categoryId as string
      counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1)
      return counts
    }, new Map<string, number>())
    .entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([categoryId]) => categoryId)
  const quickCategoryChips = mostUsedExpenseCategoryIds
    .map((categoryId) => expenseCategories.find((category) => category.id === categoryId))
    .filter((category): category is SpendingCategory => Boolean(category))
    .slice(0, 5)
  if (quickCategoryChips.length < 5) {
    for (const categoryName of ['Food & Drinks', 'Transport', 'Data & Internet', 'Other']) {
      if (quickCategoryChips.length >= 5) break
      const category = expenseCategories.find((item) =>
        item.name === categoryName
        || item.name.toLowerCase().includes(categoryName.toLowerCase()),
      )
      if (category && !quickCategoryChips.some((item) => item.id === category.id)) {
        quickCategoryChips.push(category)
      }
    }
  }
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

  function applyScannedBudget(proposal: ScannedBudgetProposal) {
    setBudgetAmount(String(proposal.amount))
    setBudgetCategoryId(proposal.categoryId)
    setBudgetMonth(proposal.budgetMonth)
    setBudgetError('')
    setShowBudgetScan(false)
    setShowBudgetForm(true)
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
    markFirstTransactionLogged()
    trackEvent('quick_add_used')
    await loadDashboardData()
  }

  async function saveScannedExpense(scanned: ScannedExpense) {
    const selectedCategory = expenseCategories.find((item) => item.id === scanned.categoryId)
    if (!selectedCategory) throw new Error('Choose an active expense category before confirming.')
    let occurredAtIso: string
    try {
      occurredAtIso = dateTimeInLagosToISO(scanned.occurredAt)
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : 'Enter a valid expense date.')
    }

    setDataError('')
    setDataLoading(true)
    const { error } = await supabase.from('expenses').insert({
      description: scanned.description,
      category: selectedCategory.name,
      category_id: selectedCategory.id,
      amount: scanned.amount,
      entry_type: 'expense',
      occurred_at: occurredAtIso,
    })
    if (error) {
      setDataLoading(false)
      throw new Error(`Could not save this expense: ${error.message}`)
    }

    setShowExpenseScan(false)
    setShowAddExpense(false)
    markFirstTransactionLogged()
    trackEvent('quick_add_used')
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
    setQuickType(type)
    setQuickAmount('')
    setQuickNote('')
    setShowQuickNote(false)
    setShowQuickMoreCategories(false)
    setQuickDate(currentDateTimeInputInLagos())
    setShowQuickDate(false)
    setQuickError('')
    if (type === 'expense') {
      setQuickCategoryId(quickCategoryChips[0]?.id ?? expenseCategories[0]?.id ?? '')
    } else if (type === 'savings') {
      setQuickCategoryId(savingsCategory?.id ?? '')
    } else {
      setQuickCategoryId('')
    }
    setShowQuickAdd(true)
  }

  async function saveQuickTransaction(withoutCategory = false) {
    const parsedAmount = Number(quickAmount.replace(/[^\d.]/g, ''))
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setQuickError('Enter an amount greater than ₦0.')
      return
    }

    let selectedCategory: SpendingCategory | undefined
    if (quickType === 'savings') {
      selectedCategory = savingsCategory
    } else if (quickType === 'expense') {
      selectedCategory = expenseCategories.find((category) => category.id === quickCategoryId)
      if (withoutCategory) {
        selectedCategory = expenseCategories.find((category) =>
          category.name.toLowerCase() === 'uncategorised'
          || category.name.toLowerCase() === 'uncategorized',
        ) ?? expenseCategories.find((category) =>
          category.name.toLowerCase() === 'other'
          || category.name.toLowerCase() === 'miscellaneous'
        ) ?? expenseCategories[0]
      }
    }

    if (quickType !== 'income' && !selectedCategory) {
      setQuickError('Choose an available category and try again.')
      return
    }

    setQuickSaving(true)
    setQuickError('')
    const row = {
      description: quickNote.trim() || (quickType === 'income' ? 'Income' : quickType === 'savings' ? 'Savings contribution' : selectedCategory?.name ?? 'Expense'),
      category: quickType === 'income' ? 'Income' : selectedCategory?.name ?? 'Expense',
      category_id: quickType === 'income' ? null : selectedCategory?.id ?? null,
      amount: parsedAmount,
      entry_type: quickType,
      occurred_at: dateTimeInLagosToISO(quickDate),
    }
    const { data, error } = await supabase.from('expenses').insert(row).select('id').single()
    if (error) {
      setQuickError('Could not log that transaction. Please try again.')
      setQuickSaving(false)
      return
    }

    setQuickSaving(false)
    setShowQuickAdd(false)
    setQuickAmount('')
    setQuickNote('')
    const categoryLabel = quickType === 'income' ? 'Income' : selectedCategory?.name ?? 'Expense'
    setQuickToast({
      message: `Logged ${money(parsedAmount)} · ${categoryLabel}`,
      transactionId: data.id,
      undoRow: row,
    })
    markFirstTransactionLogged()
    window.setTimeout(() => setQuickToast((current) => current?.transactionId === data.id ? null : current), 5000)
    await loadDashboardData()
  }

  async function undoQuickTransaction() {
    if (!quickToast) return
    if (quickToast.transactionId) {
      const { error } = await supabase
        .from('expenses')
        .delete()
        .eq('id', quickToast.transactionId)
        .eq('user_id', session.user.id)
      if (error) {
        setQuickError('Could not undo that transaction.')
        setQuickToast(null)
        return
      }
      setQuickToast(null)
      await loadDashboardData()
    }
  }

  async function openTransactionEditor(transaction: Transaction) {
    setEditableTransaction(transaction)
    setTransactionEditAmount(String(transaction.amount))
    setTransactionEditDescription(transaction.name)
    setTransactionEditCategoryId(transaction.categoryId ?? '')
    setTransactionEditType(transaction.direction)
    setTransactionEditDate(dateTimeInputInLagos(new Date(transaction.occurredAt)))
    setTransactionEditError('')
    setConfirmTransactionDelete(false)
    setLinkedTransaction(false)

    const { data, error } = await supabase
      .from('commitment_payment_links')
      .select('id')
      .eq('expense_id', transaction.id)
      .eq('user_id', session.user.id)
      .is('unlinked_at', null)
      .maybeSingle()
    if (!error && data) setLinkedTransaction(true)
  }

  async function saveTransactionEdit() {
    if (!editableTransaction) return
    const parsedAmount = Number(transactionEditAmount.replace(/[^\d.]/g, ''))
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || !transactionEditDescription.trim()) {
      setTransactionEditError('Enter a description and an amount greater than ₦0.')
      return
    }
    if (transactionEditType !== 'income' && !transactionEditCategoryId) {
      setTransactionEditError('Choose a category for this transaction.')
      return
    }

    setTransactionEditBusy(true)
    setTransactionEditError('')
    const selectedCategory = transactionEditType === 'savings'
      ? savingsCategory
      : expenseCategories.find((category) => category.id === transactionEditCategoryId)
    const updates = {
      description: transactionEditDescription.trim(),
      category: transactionEditType === 'income'
        ? 'Income'
        : selectedCategory?.name ?? 'Expense',
      category_id: transactionEditType === 'income' ? null : selectedCategory?.id ?? null,
      amount: parsedAmount,
      entry_type: transactionEditType,
      occurred_at: dateTimeInLagosToISO(transactionEditDate),
    }
    const { error } = await supabase
      .from('expenses')
      .update(updates)
      .eq('id', editableTransaction.id)
      .eq('user_id', session.user.id)
    if (error) {
      setTransactionEditError('Could not save the changes. If this is a commitment payment, edit it from Commitments.')
      setTransactionEditBusy(false)
      return
    }
    setEditableTransaction(null)
    setTransactionEditBusy(false)
    setQuickToast({ message: 'Transaction updated' })
    trackEvent('transaction_edited')
    window.setTimeout(() => setQuickToast(null), 5000)
    await loadDashboardData()
  }

  async function deleteTransaction() {
    if (!editableTransaction) return
    setTransactionEditBusy(true)
    setTransactionEditError('')
    const deleted = editableTransaction
    const originalRow = {
      description: deleted.name,
      category: deleted.category,
      category_id: deleted.categoryId,
      amount: deleted.amount,
      entry_type: deleted.direction,
      occurred_at: deleted.occurredAt,
    }
    const { error } = await supabase
      .from('expenses')
      .delete()
      .eq('id', deleted.id)
      .eq('user_id', session.user.id)
    if (error) {
      setTransactionEditError('Could not delete this transaction. Commitment-linked payments must be unlinked from Commitments first.')
      setTransactionEditBusy(false)
      return
    }
    setEditableTransaction(null)
    setConfirmTransactionDelete(false)
    setTransactionEditBusy(false)
    setQuickToast({ message: 'Transaction deleted', undoRow: originalRow })
    trackEvent('transaction_deleted')
    window.setTimeout(() => setQuickToast(null), 5000)
    await loadDashboardData()
  }

  async function undoDeletedTransaction() {
    if (!quickToast?.undoRow) return
    const { error } = await supabase.from('expenses').insert(quickToast.undoRow)
    if (error) {
      setQuickToast({ message: 'Could not restore the transaction' })
      return
    }
    setQuickToast({ message: 'Transaction restored' })
    window.setTimeout(() => setQuickToast(null), 5000)
    await loadDashboardData()
  }

  function openBudgetEditor(line: MonthlyBudgetLine) {
    const row = budgetRows.find((budget) =>
      budget.categoryId === line.resolvedCategoryId
      || budget.category === line.category
    )
    if (!row) return
    setEditableBudget(row)
    setBudgetEditAmount(String(row.amount))
    setBudgetEditError('')
    setConfirmBudgetDelete(false)
  }

  async function saveBudgetEdit() {
    if (!editableBudget) return
    const parsedAmount = Number(budgetEditAmount.replace(/[^\d.]/g, ''))
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setBudgetEditError('Enter a budget amount greater than ₦0.')
      return
    }
    setBudgetEditBusy(true)
    setBudgetEditError('')
    const { error } = await supabase
      .from('budgets')
      .update({ amount: parsedAmount })
      .eq('id', editableBudget.id)
      .eq('user_id', session.user.id)
    if (error) {
      setBudgetEditError('Could not save the budget. Please try again.')
      setBudgetEditBusy(false)
      return
    }
    setEditableBudget(null)
    setBudgetEditBusy(false)
    setQuickToast({ message: 'Budget updated' })
    window.setTimeout(() => setQuickToast(null), 5000)
    await loadDashboardData()
  }

  async function deleteBudget() {
    if (!editableBudget) return
    setBudgetEditBusy(true)
    setBudgetEditError('')
    const deleted = editableBudget
    const { error } = await supabase
      .from('budgets')
      .delete()
      .eq('id', deleted.id)
      .eq('user_id', session.user.id)
    if (error) {
      setBudgetEditError('Could not delete the budget. Please try again.')
      setBudgetEditBusy(false)
      return
    }
    setEditableBudget(null)
    setConfirmBudgetDelete(false)
    setBudgetEditBusy(false)
    setQuickToast({
      message: 'Budget deleted',
      undoBudgetRow: deleted,
    })
    window.setTimeout(() => setQuickToast(null), 5000)
    await loadDashboardData()
  }

  async function undoDeletedBudget() {
    if (!quickToast?.undoBudgetRow) return
    const deleted = quickToast.undoBudgetRow
    const { error } = await supabase.from('budgets').insert({
      user_id: session.user.id,
      category: deleted.category,
      category_id: deleted.categoryId,
      amount: deleted.amount,
      period_start: deleted.periodStart,
      period_end: deleted.periodEnd,
    })
    if (error) {
      setQuickToast({ message: 'Could not restore the budget' })
      return
    }
    setQuickToast({ message: 'Budget restored' })
    window.setTimeout(() => setQuickToast(null), 5000)
    await loadDashboardData()
  }

  function markFirstTransactionLogged() {
    const state = loadReminderState(session.user.id)
    if (!state.firstTransactionLogged) {
      saveReminderState(session.user.id, { ...state, firstTransactionLogged: true })
      trackEvent('first_transaction_logged')
      if (isGuest) setShowGuestPrompt(true)
    }
  }

  function dismissTodayReminder() {
    const state = loadReminderState(session.user.id)
    saveReminderState(session.user.id, { ...state, dismissedReminderDate: todayInLagos })
    setReminderDismissedForToday(true)
  }

  function dismissInstallPrompt() {
    const state = loadReminderState(session.user.id)
    saveReminderState(session.user.id, { ...state, installPromptDismissedAt: Date.now() })
    setShowInstallPrompt(false)
  }

  async function submitFeedback() {
    if (!feedbackMessage.trim()) {
      setFeedbackError('Tell us a little about what you thought.')
      return
    }
    setFeedbackBusy(true)
    setFeedbackError('')
    setFeedbackNotice('')
    const { error } = await supabase.from('feedback').insert({
      user_id: session.user.id,
      message: feedbackMessage.trim(),
      rating: feedbackRating,
      page: activeSection,
    })
    if (error) {
      setFeedbackError('Could not send feedback. Please try again.')
      setFeedbackBusy(false)
      return
    }
    setFeedbackBusy(false)
    setFeedbackMessage('')
    setFeedbackNotice('Thanks — your feedback was sent.')
  }

  async function requestDeletion() {
    setDeletionBusy(true)
    setDeletionNotice('')
    const { error } = await supabase.from('account_deletion_requests').insert({
      user_id: session.user.id,
    })
    if (error) {
      setDeletionNotice('Could not submit the request. Please try again.')
      setDeletionBusy(false)
      return
    }
    setDeletionBusy(false)
    setShowDeletionConfirm(false)
    setDeletionNotice('Deletion request received. The TRACKAA team will follow up through your account.')
  }

  async function sharePaydayRecap() {
    const text = [
      'My TRACKAA payday cycle recap',
      `${money(monthlyExpenses)} spent this cycle`,
      `${daysInPlan} day${daysInPlan === 1 ? '' : 's'} within my plan`,
      biggestCategory ? `Top category: ${biggestCategory.name}` : 'Top category: no spending yet',
      recapShareBalance && heroSafeToSpend !== null
        ? `${money(heroSafeToSpend)} safe to spend left`
        : '',
      'One day at a time. We keep going.',
    ].filter(Boolean).join('\n')
    if (navigator.share) {
      await navigator.share({ title: 'TRACKAA payday cycle recap', text })
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(text)
      setQuickToast({ message: 'Recap copied' })
      window.setTimeout(() => setQuickToast(null), 5000)
    }
  }

  async function acceptInstallPrompt() {
    if (!installPromptEvent) {
      dismissInstallPrompt()
      return
    }
    await installPromptEvent.prompt()
    setShowInstallPrompt(false)
  }

  function saveOnboardingProgress(step: 1 | 2 | 3 | 4) {
    setOnboardingStep(step)
  }

  async function finishOnboardingOpeningBalance() {
    const openingBalance = parseNairaInput(openingBalanceInput)
    if (openingBalance <= 0) {
      setOnboardingError('Enter the money you can actually spend right now.')
      return
    }

    setOnboardingBusy(true)
    setOnboardingError('')
    const { error } = await supabase.rpc('create_safe_to_spend_setup', {
      p_opening_amount: openingBalance,
    })
    if (error) {
      setOnboardingError('We could not save that amount. Please try again.')
      setOnboardingBusy(false)
      return
    }
    setOnboardingBusy(false)
    saveOnboardingProgress(2)
  }

  async function finishOnboardingPayday() {
    setOnboardingBusy(true)
    setOnboardingError('')
    const { error } = await supabase.from('smart_spend_preferences').upsert({
      user_id: session.user.id,
      payday_day: onboardingPayday,
      weekend_weight: onboardingWeekend,
      daily_allocations: {},
      plan_start: null,
      plan_end: null,
      plan_start_balance: null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    if (error) {
      setOnboardingError('We could not save your payday. Please try again.')
      setOnboardingBusy(false)
      return
    }
    trackEvent('payday_set')
    setOnboardingBusy(false)
    saveOnboardingProgress(3)
  }

  async function finishOnboarding() {
    setOnboardingBusy(true)
    setOnboardingError('')
    const activeBills = onboardingBills.filter((bill) =>
      bill.name.trim() && parseNairaInput(bill.amount) > 0 && bill.dueDate,
    )
    for (const bill of activeBills.slice(0, 3)) {
      const categoryId = expenseCategories[0]?.id
      if (!categoryId) {
        setOnboardingError('No bill category is available yet. You can finish setup and add bills later.')
        setOnboardingBusy(false)
        return
      }
      const { error } = await supabase.rpc('create_commitment', {
        p_name: bill.name.trim(),
        p_amount: parseNairaInput(bill.amount),
        p_frequency: bill.frequency,
        p_first_due_on: bill.dueDate,
        p_ends_on: null,
        p_category_id: categoryId,
      })
      if (error) {
        setOnboardingError('We could not add one of the bills. Please try again.')
        setOnboardingBusy(false)
        return
      }
      trackEvent('first_commitment_added')
    }

    const openingBalance = parseNairaInput(openingBalanceInput)
    const billTotal = activeBills.reduce((total, bill) => total + parseNairaInput(bill.amount), 0)
    setOnboardingRevealBalance(Math.max(openingBalance - billTotal, 0))
    setSafeSetupExists(true)
    setSafeToSpendRefreshToken((token) => token + 1)
    window.localStorage.removeItem(`trackaa-onboarding:${session.user.id}`)
    setOnboardingBusy(false)
    trackEvent('onboarding_completed')
    saveOnboardingProgress(4)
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
          {activeSection !== 'Home' && <div className="breadcrumb"><span>Pages</span><span className="breadcrumb-slash">/</span><strong>{activeSection}</strong></div>}
          <div className="topbar-actions">
            <span className="today-label">
              {new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(today)}
            </span>
            <a className="topbar-profile" href="#profile" aria-label="Go to profile"><span className="avatar avatar-small">{initials}</span><span>{firstName}</span><span className="chevron">⌄</span></a>
          </div>
        </header>

        {offline && (
          <div className="offline-banner" role="status">
            You’re offline. Check your connection before logging or changing money data.
          </div>
        )}

        <main className="dashboard-content">
          {activeSection === 'Home' ? (
            <>
              <div hidden>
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
              </div>
              <section className="welcome-row home-welcome" id="home">
                <div>
                  <p className="eyebrow">{new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(today).toUpperCase()} <span className="eyebrow-dot" /></p>
                  <h1>Good morning, {firstName} <span className="wave">✳</span></h1>
                  <p className="welcome-subtitle">Your personal finance and salary management assistant.</p>
                </div>
                {streak > 0 && (
                  <button className="streak-chip" type="button" onClick={() => openAddTransaction('expense')}>
                    <span>🔥</span><strong>{streak} day streak</strong>
                  </button>
                )}
                {streak === 0 && todaysTransactionCount === 0 && (
                  <button className="streak-chip streak-soft" type="button" onClick={() => openAddTransaction('expense')}>
                    <strong>Log today to keep your streak</strong>
                  </button>
                )}
              </section>
              {showRecap && (
                <section className="payday-recap-card" role="region" aria-label="Payday cycle recap">
                  <div><p className="section-kicker">PAYDAY CYCLE RECAP</p><h2>You’re nearly at the next payday</h2></div>
                  <div className="payday-recap-grid">
                    <div><span>Total spent</span><strong>{money(monthlyExpenses)}</strong></div>
                    <div><span>Days within plan</span><strong>{daysInPlan}</strong></div>
                    <div><span>Biggest category</span><strong>{biggestCategory?.name ?? 'No spending yet'}</strong></div>
                  </div>
                  <p className="payday-recap-copy">You’ve been checking your money and adjusting as you go. That is progress worth keeping.</p>
                  <label className="recap-balance-toggle">
                    <input type="checkbox" checked={recapShareBalance} onChange={(event) => setRecapShareBalance(event.target.checked)} />
                    Include my safe-to-spend balance
                  </label>
                  <button className="button button-secondary" type="button" onClick={() => void sharePaydayRecap()}>Share recap</button>
                </section>
              )}
              {lagosHour >= 18 && todaysTransactionCount === 0 && !reminderDismissedForToday && (
                <section className="home-reminder-banner" role="status">
                  <div><strong>Anything you forgot to log today?</strong><span>Two taps can keep your plan accurate.</span></div>
                  <button type="button" onClick={() => openAddTransaction('expense')}>Quick add</button>
                  <button className="reminder-dismiss" type="button" aria-label="Dismiss today's reminder" onClick={dismissTodayReminder}>×</button>
                </section>
              )}
              {Number(todayInLagos.slice(-2)) === smartSpendPreferences.payday_day && (
                <section className="home-reminder-banner payday-banner" role="status">
                  <div><strong>It’s payday!</strong><span>Log your salary and refresh your plan.</span></div>
                  <button type="button" onClick={() => openAddTransaction('income')}>Log salary</button>
                  <a href="#smart-spend" onClick={() => setActiveSection('Smart Spend')}>Refresh plan</a>
                </section>
              )}
              {upcomingCommitments.some((commitment) => {
                const daysLeft = (Date.parse(`${commitment.dueOn}T00:00:00.000Z`) - Date.parse(`${todayInLagos}T00:00:00.000Z`)) / 86_400_000
                return daysLeft >= 0 && daysLeft <= 2
              }) && (
                <section className="home-reminder-banner bill-banner" role="status">
                  <div><strong>A bill is due soon</strong><span>Check it on your Budget page.</span></div>
                  <a href="#budget" onClick={() => setActiveSection('Budget')}>View bill</a>
                </section>
              )}
              {showInstallPrompt && (
                <section className="home-reminder-banner install-banner" role="status">
                  <div>
                    <strong>Keep TRACKAA close</strong>
                    <span>{installPromptEvent ? 'Install the app for quicker access.' : 'On iPhone, use Share → Add to Home Screen.'}</span>
                  </div>
                  {installPromptEvent && <button type="button" onClick={() => void acceptInstallPrompt()}>Install</button>}
                  <button className="reminder-dismiss" type="button" onClick={dismissInstallPrompt}>Not now</button>
                </section>
              )}
              {isGuest && showGuestPrompt && (
                <section className="home-reminder-banner guest-banner" role="status">
                  <div><strong>Save your progress</strong><span>Create a free account so you don’t lose it.</span></div>
                  <button type="button" onClick={onUpgrade}>Create account</button>
                  <button className="reminder-dismiss" type="button" onClick={() => setShowGuestPrompt(false)}>Not now</button>
                </section>
              )}
              <section className="home-safe-hero" aria-label="Safe to spend today">
                {heroSafeToSpend === null ? (
                  <>
                    <p className="section-kicker">YOUR SAFE-TO-SPEND NUMBER</p>
                    <h2>Set up your available money</h2>
                    <p>Add your opening balance so TRACKAA can show what you can safely spend until payday.</p>
                    <a className="button button-primary" href="#smart-spend" onClick={() => setActiveSection('Smart Spend')}>Set up Smart Spend</a>
                  </>
                ) : heroSafeToSpend === 0 ? (
                  <>
                    <p className="section-kicker">UNTIL PAYDAY</p>
                    <h2>You can spend ₦0 today</h2>
                    <p>No discretionary balance remains. Review your bills or budgets before your next payday.</p>
                    <a className="button button-secondary" href="#budget" onClick={() => setActiveSection('Budget')}>Review bills and budgets</a>
                  </>
                ) : (
                  <>
                    <p className="section-kicker">{todaysPlannedAllocation !== null ? 'YOUR SPENDING LIMIT TODAY' : 'AVAILABLE UNTIL PAYDAY'}</p>
                    <h2>{todaysPlannedAllocation !== null
                      ? `You can spend ${money(Math.max(todaysPlannedAllocation - todaysDiscretionarySpend, 0))} today`
                      : `You can spend ${money(heroSafeToSpend)} today`}</h2>
                    <p>{daysUntilPayday !== null
                      ? `${money(heroSafeToSpend)} safe to spend until payday · ${daysUntilPayday} day${daysUntilPayday === 1 ? '' : 's'}`
                      : `${money(heroSafeToSpend)} safe to spend until payday`}</p>
                    {todaysPlannedAllocation !== null && (
                      <div className="home-plan-progress">
                        <div className="home-plan-progress-label">
                          <span>Today’s plan</span>
                          <strong>{money(todaysDiscretionarySpend)} of {money(todaysPlannedAllocation)}</strong>
                        </div>
                        <div
                          className={`home-plan-progress-track${todaysPlanIsOver ? ' is-over' : todaysPlanIsClose ? ' is-close' : ''}`}
                          role="progressbar"
                          aria-label="Today's spending compared with today's plan"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(todaysPlanProgress)}
                        >
                          <span style={{ width: `${todaysPlanProgress}%` }} />
                        </div>
                        <p className={todaysPlanIsOver ? 'home-plan-status over' : todaysPlanIsClose ? 'home-plan-status close' : 'home-plan-status'}>
                          {todaysPlanIsOver
                            ? 'You’ve gone past today’s plan. Tomorrow’s will adjust.'
                            : todaysPlanIsClose
                              ? 'You’re close to today’s limit. Keep an eye on the little spends.'
                              : 'You’re on track for today.'}
                        </p>
                      </div>
                    )}
                    <a className="home-adjust-plan" href="#smart-spend" onClick={() => setActiveSection('Smart Spend')}>Adjust my plan <span>→</span></a>
                  </>
                )}
              </section>

              <section className="home-quick-actions" aria-label="Quick transaction actions">
                <button type="button" onClick={() => openAddTransaction('expense')}>
                  <span className="home-quick-icon"><Icon name="arrow-up-right" size={18} /></span>
                  <span><strong>Log expense</strong><small>Quick add</small></span>
                  <Icon name="plus" size={18} />
                </button>
                <button type="button" onClick={() => openAddTransaction('income')}>
                  <span className="home-quick-icon"><Icon name="arrow-down-left" size={18} /></span>
                  <span><strong>Log income</strong><small>Add salary or money in</small></span>
                  <Icon name="plus" size={18} />
                </button>
                <button type="button" onClick={() => openAddTransaction('savings')}>
                  <span className="home-quick-icon"><Icon name="check" size={18} /></span>
                  <span><strong>Log savings</strong><small>Record a contribution</small></span>
                  <Icon name="plus" size={18} />
                </button>
              </section>

              {upcomingCommitments.length > 0 && (
                <section className="home-upcoming-bills" aria-label="Upcoming bills">
                  <div className="home-section-heading">
                    <h2>Upcoming bills</h2>
                    <a href="#budget" onClick={() => setActiveSection('Budget')}>View all</a>
                  </div>
                  <div className="home-bill-list">
                    {upcomingCommitments.map((commitment) => {
                      const dueDate = Date.parse(`${commitment.dueOn}T00:00:00.000Z`)
                      const todayDate = Date.parse(`${todayInLagos}T00:00:00.000Z`)
                      const daysLeft = Math.max(0, Math.round((dueDate - todayDate) / 86_400_000))
                      return (
                        <a
                          className="home-bill-item"
                          href="#budget"
                          key={`${commitment.categoryName}-${commitment.dueOn}`}
                          onClick={() => setActiveSection('Budget')}
                        >
                          <span><strong>{commitment.categoryName || 'Upcoming bill'}</strong><small>{daysLeft === 0 ? 'Due today' : `Due in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`}</small></span>
                          <strong>{money(commitment.amount)}</strong>
                          <Icon name="arrow-up-right" size={16} />
                        </a>
                      )
                    })}
                  </div>
                </section>
              )}

              <section className="home-recent-transactions" aria-label="Last three transactions">
                <div className="home-section-heading">
                  <h2>Recent transactions</h2>
                  <a href="#transactions" onClick={() => setActiveSection('Transactions')}>See all</a>
                </div>
                {transactions.length > 0 ? (
                  <div className="home-recent-list">
                    {transactions.slice(0, 3).map((transaction) => (
                      <button
                        className="home-recent-item"
                        type="button"
                        key={transaction.id}
                        onClick={() => setActiveSection('Transactions')}
                      >
                        <span className={`transaction-icon transaction-${transaction.color}`}>
                          <Icon name={transaction.icon} size={17} />
                        </span>
                        <span><strong>{transaction.name}</strong><small>{transaction.category} · {transaction.date}</small></span>
                        <strong className={transaction.direction === 'income' ? 'income-amount' : undefined}>
                          {transaction.direction === 'income' ? '+' : '−'}{money(transaction.amount)}
                        </strong>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="home-empty-action">
                    <p>No transactions yet. Log your first one to see it here.</p>
                    <button className="button button-primary" type="button" onClick={() => openAddTransaction('expense')}>Log my first spend</button>
                  </div>
                )}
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

          {activeSection === 'Analytics' && transactions.length < 5 && (
            <section className="beta-empty-state">
              <h2>Log 5 transactions to unlock your insights</h2>
              <p>You’re {transactions.length} of 5 there. A few entries will make your spending picture clearer.</p>
              <div className="beta-empty-progress" role="progressbar" aria-valuemin={0} aria-valuemax={5} aria-valuenow={Math.min(transactions.length, 5)}><span style={{ width: `${Math.min(transactions.length / 5 * 100, 100)}%` }} /></div>
              <button className="button button-primary" type="button" onClick={() => openAddTransaction('expense')}>Log a transaction</button>
            </section>
          )}

          {activeSection === 'Analytics' && transactions.length >= 5 && <section className="overview-grid" aria-label="Monthly financial overview">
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

          {(activeSection === 'Budget' || (activeSection === 'Analytics' && transactions.length >= 5)) && <section className={`middle-grid ${activeSection === 'Budget' ? 'budget-page-grid' : 'analytics-page-grid'}`}>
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
                  {betaFeatureFlags.customCategoryManager && <button className="manage-categories-button" onClick={() => setShowCategoryManager(true)}>Manage categories</button>}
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
                        {betaFeatureFlags.categorySpendingLimits && item.spending_limit !== null && (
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
              {betaFeatureFlags.customCategoryManager && <button className="manage-categories-button" type="button" onClick={() => setShowCategoryManager(true)}>Manage categories</button>}
            </article>
          </section>}

          {activeSection === 'Budget' && betaFeatureFlags.categoryBudgetPrompt && transactions.length >= 10 && monthlyBudget === 0 && (
            <section className="beta-budget-suggestion">
              <div><strong>Want to set a limit for Food?</strong><span>A small starting budget can help keep your week steady.</span></div>
              <button className="button button-secondary" type="button" onClick={() => {
                setBudgetCategoryId(expenseCategories.find((category) => category.name.toLowerCase().includes('food'))?.id ?? expenseCategories[0]?.id ?? '')
                setShowBudgetForm(true)
              }}>Set a limit</button>
            </section>
          )}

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
                    <article
                      className={`monthly-budget-row status-${line.status}`}
                      key={line.resolvedCategoryId}
                      role="button"
                      tabIndex={0}
                      onClick={() => openBudgetEditor(line)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') openBudgetEditor(line)
                      }}
                    >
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

          {activeSection === 'Analytics' && transactions.length >= 5 && <section className="panel insights-panel" aria-labelledby="insights-title">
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
                <div
                  className="transaction-row"
                  key={transaction.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => void openTransactionEditor(transaction)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') void openTransactionEditor(transaction)
                  }}
                >
                  <span className={`transaction-icon transaction-${transaction.color}`}><Icon name={transaction.icon} size={18} /></span>
                  <div className="transaction-name"><strong>{transaction.name}</strong><span>{transaction.direction === 'income' ? 'Received' : transaction.direction === 'savings' ? 'Savings contribution' : 'Payment'}</span></div>
                  {transaction.direction === 'expense' && transaction.categoryId && activeCategories.some((item) => item.id === transaction.categoryId) ? (
                    <select className="transaction-category-select" aria-label={`Category for ${transaction.name}`} value={transaction.categoryId} onClick={(event) => event.stopPropagation()} onChange={(event) => {
                      event.stopPropagation()
                      void changeTransactionCategory(transaction.id, event.target.value)
                    }}>
                      {expenseCategories.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
                    </select>
                  ) : <span className="transaction-category">{transaction.category}</span>}
                  {!transaction.categoryId && <span className="uncategorised-badge">Uncategorised</span>}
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
                <button className="button button-secondary" type="button" onClick={() => setShowFeedback(true)}>Send feedback</button>
                <button className="button button-secondary deletion-request-button" type="button" onClick={() => setShowDeletionConfirm(true)}>Request deletion</button>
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

      <button
        className="quick-add-fab"
        type="button"
        aria-label="Quick add transaction"
        onClick={() => openAddTransaction('expense')}
      >
        <Icon name="plus" size={25} />
      </button>

      {quickToast && (
        <div className="quick-toast" role="status">
          <span>{quickToast.message}</span>
          {(quickToast.transactionId || quickToast.undoRow || quickToast.undoBudgetRow) && (
            <button type="button" onClick={() => {
              if (quickToast.undoBudgetRow) void undoDeletedBudget()
              else if (quickToast.undoRow) void undoDeletedTransaction()
              else void undoQuickTransaction()
            }}>Undo</button>
          )}
        </div>
      )}

      {showFeedback && (
        <div className="quick-add-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !feedbackBusy) setShowFeedback(false)
        }}>
          <section className="quick-add-sheet feedback-sheet" role="dialog" aria-modal="true" aria-labelledby="feedback-title">
            <div className="quick-add-grabber" aria-hidden="true" />
            <div className="quick-add-heading">
              <div><p className="section-kicker">TRACKAA FEEDBACK</p><h2 id="feedback-title">How is TRACKAA feeling?</h2></div>
              <button className="icon-button close-button" type="button" disabled={feedbackBusy} aria-label="Close feedback" onClick={() => setShowFeedback(false)}>×</button>
            </div>
            <div className="feedback-rating" aria-label="Rating">
              {[1, 2, 3, 4, 5].map((rating) => (
                <button type="button" key={rating} className={feedbackRating === rating ? 'selected' : ''} onClick={() => setFeedbackRating(rating)}>{rating}</button>
              ))}
            </div>
            <textarea
              value={feedbackMessage}
              maxLength={1000}
              onChange={(event) => setFeedbackMessage(event.target.value)}
              placeholder="Tell us what would make it better"
            />
            {feedbackError && <p className="quick-add-error" role="alert">{feedbackError}</p>}
            {feedbackNotice && <p className="feedback-notice" role="status">{feedbackNotice}</p>}
            <button className="button button-primary quick-save-button" type="button" disabled={feedbackBusy} onClick={() => void submitFeedback()}>
              {feedbackBusy ? 'Sending…' : 'Send feedback'}
            </button>
          </section>
        </div>
      )}

      {showDeletionConfirm && (
        <div className="quick-add-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !deletionBusy) setShowDeletionConfirm(false)
        }}>
          <section className="quick-add-sheet edit-sheet" role="dialog" aria-modal="true" aria-labelledby="deletion-title">
            <div className="quick-add-grabber" aria-hidden="true" />
            <div className="quick-add-heading">
              <div><p className="section-kicker">ACCOUNT PRIVACY</p><h2 id="deletion-title">Request account deletion?</h2></div>
              <button className="icon-button close-button" type="button" disabled={deletionBusy} aria-label="Close deletion request" onClick={() => setShowDeletionConfirm(false)}>×</button>
            </div>
            <p className="linked-transaction-warning">This sends a deletion request to the TRACKAA team. It does not delete your data immediately.</p>
            {deletionNotice && <p className="feedback-notice" role="status">{deletionNotice}</p>}
            <div className="edit-sheet-actions">
              <button className="button button-secondary" type="button" disabled={deletionBusy} onClick={() => setShowDeletionConfirm(false)}>Not now</button>
              <button className="button delete-button" type="button" disabled={deletionBusy} onClick={() => void requestDeletion()}>
                {deletionBusy ? 'Sending…' : 'Request deletion'}
              </button>
            </div>
          </section>
        </div>
      )}

      {showQuickAdd && (
        <div className="quick-add-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !quickSaving) setShowQuickAdd(false)
        }}>
          <section className="quick-add-sheet" role="dialog" aria-modal="true" aria-labelledby="quick-add-title">
            <div className="quick-add-grabber" aria-hidden="true" />
            <div className="quick-add-heading">
              <div>
                <p className="section-kicker">QUICK ADD</p>
                <h2 id="quick-add-title">Log a transaction</h2>
              </div>
              <button className="icon-button close-button" type="button" aria-label="Close quick add" disabled={quickSaving} onClick={() => setShowQuickAdd(false)}>
                <Icon name="close" size={20} />
              </button>
            </div>

            <div className="quick-type-toggle" aria-label="Transaction type">
              {(['expense', 'income', 'savings'] as const).map((type) => (
                <button
                  type="button"
                  key={type}
                  className={quickType === type ? 'selected' : ''}
                  onClick={() => {
                    setQuickType(type)
                    setQuickError('')
                    if (type === 'expense') setQuickCategoryId(quickCategoryChips[0]?.id ?? expenseCategories[0]?.id ?? '')
                    if (type === 'savings') setQuickCategoryId(savingsCategory?.id ?? '')
                    if (type === 'income') setQuickCategoryId('')
                  }}
                >
                  {type === 'expense' ? 'Expense' : type === 'income' ? 'Income' : 'Savings'}
                </button>
              ))}
            </div>

            <label className="quick-add-amount" htmlFor="quick-add-amount">
              <span>₦</span>
              <input
                id="quick-add-amount"
                inputMode="decimal"
                autoFocus
                value={quickAmount}
                onChange={(event) => setQuickAmount(formatNairaInput(event.target.value))}
                placeholder="0"
              />
            </label>

            {quickType === 'expense' && (
              <div className="quick-category-area">
                <span>Category</span>
                <div className="quick-category-chips">
                  {(showQuickMoreCategories ? expenseCategories : quickCategoryChips).slice(0, showQuickMoreCategories ? undefined : 5).map((category) => (
                    <button
                      type="button"
                      key={category.id}
                      className={quickCategoryId === category.id ? 'selected' : ''}
                      onClick={() => {
                        setQuickCategoryId(category.id)
                        setQuickError('')
                      }}
                    >
                      {category.name}
                    </button>
                  ))}
                  {!showQuickMoreCategories && (
                    <button type="button" className="quick-more-button" onClick={() => setShowQuickMoreCategories(true)}>More</button>
                  )}
                </div>
              </div>
            )}

            {quickType === 'savings' && (
              <p className="quick-category-note">Savings · {savingsCategory?.name ?? 'Savings category unavailable'}</p>
            )}

            <button className="quick-disclosure" type="button" onClick={() => setShowQuickNote((visible) => !visible)}>
              {showQuickNote ? 'Hide note' : 'Add a note'}
            </button>
            {showQuickNote && (
              <input
                className="quick-note-input"
                value={quickNote}
                maxLength={120}
                onChange={(event) => setQuickNote(event.target.value)}
                placeholder="What was this for?"
              />
            )}

            <button className="quick-disclosure" type="button" onClick={() => setShowQuickDate((visible) => !visible)}>
              {showQuickDate ? 'Hide date' : `Date · ${formatTransactionDate(dateTimeInLagosToISO(quickDate))}`}
            </button>
            {showQuickDate && (
              <input
                className="quick-date-input"
                type="datetime-local"
                value={quickDate}
                onChange={(event) => setQuickDate(event.target.value)}
              />
            )}

            {quickError && <p className="quick-add-error" role="alert">{quickError}</p>}
            <button
              className="button button-primary quick-save-button"
              type="button"
              disabled={quickSaving || (quickType !== 'income' && !quickCategoryId)}
              onClick={() => void saveQuickTransaction(false)}
            >
              {quickSaving ? 'Saving…' : 'Save'}
            </button>
            {quickType === 'expense' && (
              <button className="quick-save-later" type="button" disabled={quickSaving} onClick={() => void saveQuickTransaction(true)}>
                Save without category
              </button>
            )}
          </section>
        </div>
      )}

      {showOnboarding && (
        <div className="onboarding-overlay" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
          <section className="onboarding-sheet">
            {onboardingStep < 4 && (
              <div className="onboarding-progress">
                <span>{onboardingStep}/3</span>
                <div aria-label={`Setup progress: step ${onboardingStep} of 3`}>
                  <span style={{ width: `${(onboardingStep / 3) * 100}%` }} />
                </div>
              </div>
            )}

            {onboardingStep === 1 && (
              <>
                <div className="onboarding-heading">
                  <p className="section-kicker">QUICK SETUP</p>
                  <h2 id="onboarding-title">How much money do you have available right now?</h2>
                  <p>Include cash and bank balances you can actually spend.</p>
                </div>
                <label className="onboarding-money-input" htmlFor="onboarding-opening">
                  <span>₦</span>
                  <input
                    id="onboarding-opening"
                    inputMode="decimal"
                    autoFocus
                    value={openingBalanceInput}
                    onChange={(event) => setOpeningBalanceInput(formatNairaInput(event.target.value))}
                    placeholder="0"
                  />
                </label>
                {onboardingError && <p className="onboarding-error" role="alert">{onboardingError}</p>}
                <button className="button button-primary onboarding-next" type="button" disabled={onboardingBusy} onClick={() => void finishOnboardingOpeningBalance()}>
                  {onboardingBusy ? 'Saving…' : 'Continue'}
                </button>
              </>
            )}

            {onboardingStep === 2 && (
              <>
                <div className="onboarding-heading">
                  <p className="section-kicker">QUICK SETUP</p>
                  <h2 id="onboarding-title">When is your next payday?</h2>
                  <p>We’ll use this to spread your available spending across the days ahead.</p>
                </div>
                <label className="onboarding-picker" htmlFor="onboarding-payday">
                  <span>Payday</span>
                  <select id="onboarding-payday" value={onboardingPayday} onChange={(event) => setOnboardingPayday(Number(event.target.value))}>
                    {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => (
                      <option key={day} value={day}>{day}{day === 1 ? 'st' : day === 2 ? 'nd' : day === 3 ? 'rd' : 'th'} of each month</option>
                    ))}
                  </select>
                </label>
                <details className="onboarding-advanced">
                  <summary>Advanced</summary>
                  <label htmlFor="onboarding-weekend">Weekend flexibility</label>
                  <select id="onboarding-weekend" value={onboardingWeekend} onChange={(event) => setOnboardingWeekend(Number(event.target.value))}>
                    <option value="1">Balanced</option>
                    <option value="1.25">A little more</option>
                    <option value="1.35">Recommended</option>
                    <option value="1.5">More flexibility</option>
                  </select>
                </details>
                {onboardingError && <p className="onboarding-error" role="alert">{onboardingError}</p>}
                <div className="onboarding-actions">
                  <button className="button button-secondary" type="button" onClick={() => saveOnboardingProgress(1)}>Back</button>
                  <button className="button button-primary" type="button" disabled={onboardingBusy} onClick={() => void finishOnboardingPayday()}>
                    {onboardingBusy ? 'Saving…' : 'Continue'}
                  </button>
                </div>
              </>
            )}

            {onboardingStep === 3 && (
              <>
                <div className="onboarding-heading">
                  <p className="section-kicker">QUICK SETUP</p>
                  <h2 id="onboarding-title">What are your biggest bills before payday?</h2>
                  <p>Add up to three, or skip and do this later.</p>
                </div>
                <div className="onboarding-bills">
                  {onboardingBills.map((bill, index) => (
                    <div className="onboarding-bill" key={index}>
                      <input
                        aria-label={`Bill ${index + 1} name`}
                        value={bill.name}
                        maxLength={120}
                        placeholder="e.g. Rent"
                        onChange={(event) => setOnboardingBills((current) => current.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, name: event.target.value } : item))}
                      />
                      <input
                        aria-label={`Bill ${index + 1} amount`}
                        inputMode="decimal"
                        value={bill.amount}
                        placeholder="Amount"
                        onChange={(event) => setOnboardingBills((current) => current.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, amount: formatNairaInput(event.target.value) } : item))}
                      />
                      <input
                        aria-label={`Bill ${index + 1} due date`}
                        type="date"
                        value={bill.dueDate}
                        onChange={(event) => setOnboardingBills((current) => current.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, dueDate: event.target.value } : item))}
                      />
                      <select
                        aria-label={`Bill ${index + 1} frequency`}
                        value={bill.frequency}
                        onChange={(event) => setOnboardingBills((current) => current.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, frequency: event.target.value as 'once' | 'monthly' } : item))}
                      >
                        <option value="once">One-time</option>
                        <option value="monthly">Monthly</option>
                      </select>
                    </div>
                  ))}
                  {onboardingBills.length < 3 && (
                    <button className="onboarding-add-bill" type="button" onClick={() => setOnboardingBills((current) => [
                      ...current,
                      { name: '', amount: '', dueDate: '', frequency: 'once' },
                    ])}>+ Add another bill</button>
                  )}
                </div>
                {onboardingError && <p className="onboarding-error" role="alert">{onboardingError}</p>}
                <button className="onboarding-skip" type="button" onClick={() => void finishOnboarding()}>Skip for now</button>
                <div className="onboarding-actions">
                  <button className="button button-secondary" type="button" onClick={() => saveOnboardingProgress(2)}>Back</button>
                  <button className="button button-primary" type="button" disabled={onboardingBusy} onClick={() => void finishOnboarding()}>
                    {onboardingBusy ? 'Finishing…' : 'Finish'}
                  </button>
                </div>
              </>
            )}

            {onboardingStep === 4 && (
              <div className="onboarding-reveal">
                <span className="onboarding-reveal-mark" aria-hidden="true">✦</span>
                <p className="section-kicker">YOU’RE SET</p>
                <h2 id="onboarding-title">{money(onboardingRevealBalance ?? parseNairaInput(openingBalanceInput))}</h2>
                <p>That’s what you can spend until payday. Let’s keep it safe.</p>
                <button className="button button-primary onboarding-next" type="button" onClick={() => {
                  setShowOnboarding(false)
                  setActiveSection('Home')
                  window.location.hash = '#home'
                  openAddTransaction('expense')
                }}>Log your first spend</button>
              </div>
            )}
          </section>
        </div>
      )}

      {editableTransaction && (
        <div className="quick-add-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !transactionEditBusy) setEditableTransaction(null)
        }}>
          <section className="quick-add-sheet edit-sheet" role="dialog" aria-modal="true" aria-labelledby="edit-transaction-title">
            <div className="quick-add-grabber" aria-hidden="true" />
            <div className="quick-add-heading">
              <div><p className="section-kicker">TRANSACTION</p><h2 id="edit-transaction-title">Edit or delete</h2></div>
              <button className="icon-button close-button" type="button" disabled={transactionEditBusy} aria-label="Close transaction editor" onClick={() => setEditableTransaction(null)}><Icon name="close" size={20} /></button>
            </div>

            {linkedTransaction ? (
              <div className="linked-transaction-warning" role="alert">
                <strong>This transaction is linked to a commitment.</strong>
                <p>Unlink it from Commitments before editing or deleting it.</p>
                <a className="button button-secondary" href="#budget" onClick={() => setEditableTransaction(null)}>Go to Commitments</a>
              </div>
            ) : confirmTransactionDelete ? (
              <div className="delete-confirmation">
                <strong>Delete this transaction?</strong>
                <p>{editableTransaction.name} · {money(editableTransaction.amount)} will be removed. You’ll have 5 seconds to undo.</p>
                <div className="edit-sheet-actions">
                  <button className="button button-secondary" type="button" disabled={transactionEditBusy} onClick={() => setConfirmTransactionDelete(false)}>Keep it</button>
                  <button className="button delete-button" type="button" disabled={transactionEditBusy} onClick={() => void deleteTransaction()}>
                    {transactionEditBusy ? 'Deleting…' : 'Delete transaction'}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <label className="edit-field">
                  <span>Description</span>
                  <input value={transactionEditDescription} maxLength={120} onChange={(event) => setTransactionEditDescription(event.target.value)} />
                </label>
                <label className="edit-field">
                  <span>Amount</span>
                  <div className="edit-amount"><b>₦</b><input inputMode="decimal" value={transactionEditAmount} onChange={(event) => setTransactionEditAmount(formatNairaInput(event.target.value))} /></div>
                </label>
                <label className="edit-field">
                  <span>Type</span>
                  <select value={transactionEditType} onChange={(event) => setTransactionEditType(event.target.value as Transaction['direction'])}>
                    <option value="expense">Expense</option>
                    <option value="income">Income</option>
                    <option value="savings">Savings</option>
                  </select>
                </label>
                {transactionEditType !== 'income' && (
                  <label className="edit-field">
                    <span>Category</span>
                    <select value={transactionEditCategoryId} onChange={(event) => setTransactionEditCategoryId(event.target.value)}>
                      {(transactionEditType === 'savings' ? savingsCategory ? [savingsCategory] : [] : expenseCategories).map((category) => (
                        <option value={category.id} key={category.id}>{category.name}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="edit-field">
                  <span>Date and time</span>
                  <input type="datetime-local" value={transactionEditDate} onChange={(event) => setTransactionEditDate(event.target.value)} />
                </label>
                {transactionEditError && <p className="quick-add-error" role="alert">{transactionEditError}</p>}
                <div className="edit-sheet-actions">
                  <button className="button button-secondary delete-link-button" type="button" disabled={transactionEditBusy} onClick={() => setConfirmTransactionDelete(true)}>Delete</button>
                  <button className="button button-primary" type="button" disabled={transactionEditBusy} onClick={() => void saveTransactionEdit()}>
                    {transactionEditBusy ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {editableBudget && (
        <div className="quick-add-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !budgetEditBusy) setEditableBudget(null)
        }}>
          <section className="quick-add-sheet edit-sheet" role="dialog" aria-modal="true" aria-labelledby="edit-budget-title">
            <div className="quick-add-grabber" aria-hidden="true" />
            <div className="quick-add-heading">
              <div><p className="section-kicker">MONTHLY BUDGET</p><h2 id="edit-budget-title">{editableBudget.category}</h2></div>
              <button className="icon-button close-button" type="button" disabled={budgetEditBusy} aria-label="Close budget editor" onClick={() => setEditableBudget(null)}><Icon name="close" size={20} /></button>
            </div>
            {confirmBudgetDelete ? (
              <div className="delete-confirmation">
                <strong>Delete this budget?</strong>
                <p>{editableBudget.category} · {money(editableBudget.amount)} will be removed. You’ll have 5 seconds to undo.</p>
                <div className="edit-sheet-actions">
                  <button className="button button-secondary" type="button" disabled={budgetEditBusy} onClick={() => setConfirmBudgetDelete(false)}>Keep it</button>
                  <button className="button delete-button" type="button" disabled={budgetEditBusy} onClick={() => void deleteBudget()}>
                    {budgetEditBusy ? 'Deleting…' : 'Delete budget'}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <label className="edit-field">
                  <span>Budget amount</span>
                  <div className="edit-amount"><b>₦</b><input inputMode="decimal" value={budgetEditAmount} onChange={(event) => setBudgetEditAmount(formatNairaInput(event.target.value))} /></div>
                </label>
                {budgetEditError && <p className="quick-add-error" role="alert">{budgetEditError}</p>}
                <div className="edit-sheet-actions">
                  <button className="button button-secondary delete-link-button" type="button" disabled={budgetEditBusy} onClick={() => setConfirmBudgetDelete(true)}>Delete</button>
                  <button className="button button-primary" type="button" disabled={budgetEditBusy} onClick={() => void saveBudgetEdit()}>
                    {budgetEditBusy ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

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
            {entryType === 'expense' && !receiptToReview && (
              <button
                type="button"
                className="button button-secondary scan-expense-entry-button"
                onClick={() => {
                  setShowAddExpense(false)
                  setShowExpenseScan(true)
                }}
              >
                Scan / Upload
              </button>
            )}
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
                  {entryType === 'expense' && betaFeatureFlags.customCategoryManager && <button className="inline-category-link" type="button" onClick={() => { setShowAddExpense(false); setShowCategoryManager(true) }}>Can’t find a category? Create your own</button>}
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
      {showExpenseScan && (
        <ScanExpense
          categories={expenseCategories.map((category): ScanCategory => ({
            id: category.id,
            name: category.name,
            groupName: category.group_name,
          }))}
          onClose={() => {
            setShowExpenseScan(false)
            setShowAddExpense(true)
          }}
          onManualEntry={() => {
            setShowExpenseScan(false)
            setEntryType('expense')
            setShowAddExpense(true)
          }}
          onConfirm={saveScannedExpense}
        />
      )}
      {showBudgetForm && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !budgetSaving) setShowBudgetForm(false) }}>
          <section className="expense-modal budget-create-modal" role="dialog" aria-modal="true" aria-labelledby="budget-create-title">
            <div className="modal-heading">
              <div><p className="section-kicker">PLAN YOUR SPENDING</p><h2 id="budget-create-title">Create monthly budget</h2></div>
              <button className="icon-button close-button" aria-label="Close budget form" disabled={budgetSaving} onClick={() => setShowBudgetForm(false)}><Icon name="close" size={20} /></button>
            </div>
            <button type="button" className="button button-secondary scan-expense-entry-button" onClick={() => {
              setShowBudgetForm(false)
              setShowBudgetScan(true)
            }}>
              Scan / Upload budget plan
            </button>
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
      {showBudgetScan && (
        <ScanBudget
          categories={expenseCategories.map((category): ScanCategory => ({
            id: category.id,
            name: category.name,
            groupName: category.group_name,
          }))}
          defaultBudgetMonth={budgetMonth}
          onClose={() => {
            setShowBudgetScan(false)
            setShowBudgetForm(true)
          }}
          onManualEntry={() => {
            setShowBudgetScan(false)
            setShowBudgetForm(true)
          }}
          onUseBudget={applyScannedBudget}
        />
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
    let active = true
    const timeout = window.setTimeout(() => {
      if (active) setAuthReady(true)
    }, 8000)

    const handlePopState = () => setPath(window.location.pathname)
    window.addEventListener('popstate', handlePopState)

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      window.clearTimeout(timeout)
      setSession(nextSession)
      setAuthReady(true)
      if (event === 'PASSWORD_RECOVERY') {
        window.history.replaceState({}, '', authPaths['reset-password'])
        setPath(authPaths['reset-password'])
      }
    })

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      window.clearTimeout(timeout)
      if (error) {
        setAuthError(`Could not restore your session: ${error.message}`)
      } else {
        setSession(data.session)
      }
      setAuthReady(true)
    }).catch((error: unknown) => {
      if (!active) return
      window.clearTimeout(timeout)
      setAuthError(error instanceof Error ? `Could not restore your session: ${error.message}` : 'Could not restore your session.')
      setAuthReady(true)
    })

    return () => {
      active = false
      window.clearTimeout(timeout)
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
