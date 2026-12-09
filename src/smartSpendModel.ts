export type SmartSpendTransaction = {
  amount: number
  occurredAt: string
  direction: 'income' | 'expense' | 'savings'
  categoryId?: string | null
}

export type SmartSpendReservation = {
  dueOn: string
  amount: number
}

export type SmartSpendBudget = {
  categoryId: string
  amount: number
}

export type SmartSpendDay = {
  date: string
  weekday: string
  category: string
  allocation: number
  weight: number
}

export type SmartSpendPlan = {
  payday: string
  days: SmartSpendDay[]
  totalAllocated: number
  daysUntilPayday: number
  usedHistoricalPattern: boolean
}

const DAY_MS = 86_400_000
const DEFAULT_WEEKDAY_WEIGHTS = [1.15, 0.85, 0.85, 0.85, 0.85, 1.1, 1.4]

function toCents(amount: number): number {
  if (!Number.isFinite(amount)) throw new Error('A spending amount must be a finite number.')
  return Math.round(amount * 100)
}

function dateFromString(value: string): Date {
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value.slice(0, 10)) {
    throw new Error('A spending plan contains an invalid date.')
  }
  return parsed
}

function dateString(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function daysBetween(start: string, end: string): number {
  return Math.round((dateFromString(end).getTime() - dateFromString(start).getTime()) / DAY_MS)
}

export function getNextPaydayDate(today: string, paydayDay: number): string {
  if (!Number.isInteger(paydayDay) || paydayDay < 1 || paydayDay > 31) {
    throw new Error('Payday must be a day between 1 and 31.')
  }
  const todayDate = dateFromString(today)
  let year = todayDate.getUTCFullYear()
  let month = todayDate.getUTCMonth()
  const targetInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  let target = new Date(Date.UTC(year, month, Math.min(paydayDay, targetInMonth)))
  if (dateString(target) <= today) {
    month += 1
    year += Math.floor(month / 12)
    month %= 12
    const targetInNextMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
    target = new Date(Date.UTC(year, month, Math.min(paydayDay, targetInNextMonth)))
  }
  return dateString(target)
}

function weekdayName(date: Date): string {
  return new Intl.DateTimeFormat('en-NG', { timeZone: 'UTC', weekday: 'long' }).format(date)
}

function spendingCategory(weekday: number): string {
  if (weekday >= 1 && weekday <= 4) return 'Monday–Thursday'
  if (weekday === 5) return 'Friday'
  if (weekday === 6) return 'Saturday'
  return 'Sunday'
}

function historicalWeights(transactions: SmartSpendTransaction[]): number[] | null {
  const expenses = transactions.filter(
    (transaction) => transaction.direction === 'expense' && Number.isFinite(transaction.amount) && transaction.amount > 0,
  )
  if (expenses.length < 20) return null

  const dailyTotals = new Map<string, number>()
  for (const transaction of expenses) {
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(transaction.occurredAt))
    dailyTotals.set(day, (dailyTotals.get(day) ?? 0) + transaction.amount)
  }
  const dates = [...dailyTotals.keys()].sort()
  const span = daysBetween(dates[0], dates[dates.length - 1]) + 1
  if (span < 28) return null

  const weekdayTotals = Array(7).fill(0) as number[]
  const weekdayCounts = Array(7).fill(0) as number[]
  const firstDay = dateFromString(dates[0])
  for (let offset = 0; offset < span; offset += 1) {
    const date = new Date(firstDay.getTime() + offset * DAY_MS)
    const weekday = date.getUTCDay()
    weekdayTotals[weekday] += dailyTotals.get(dateString(date)) ?? 0
    weekdayCounts[weekday] += 1
  }

  const averages = weekdayTotals.map((total, weekday) => total / weekdayCounts[weekday])
  const overallAverage = averages.reduce((total, amount) => total + amount, 0) / 7
  if (overallAverage <= 0) return null
  return averages.map((average) => Math.min(Math.max(average / overallAverage, 0.7), 1.5))
}

function distributeCents(totalCents: number, weights: number[]): number[] {
  if (!weights.length) return []
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  const shares = weights.map((weight) => (totalCents * weight) / totalWeight)
  const allocations = shares.map(Math.floor)
  let remainingCents = totalCents - allocations.reduce((sum, amount) => sum + amount, 0)
  const byLargestRemainder = shares
    .map((share, index) => ({ index, fraction: share - allocations[index] }))
    .sort((left, right) => right.fraction - left.fraction || left.index - right.index)
  for (let index = 0; index < remainingCents; index += 1) {
    allocations[byLargestRemainder[index].index] += 1
  }
  return allocations
}

export function generateSmartSpendPlan(
  balance: number,
  today: string,
  paydayDay: number,
  weekendWeight: number,
  transactions: SmartSpendTransaction[],
  reservations: SmartSpendReservation[],
): SmartSpendPlan {
  if (!Number.isFinite(balance) || balance < 0) throw new Error('Safe to Spend must be zero or more.')
  if (!Number.isFinite(weekendWeight) || weekendWeight < 1 || weekendWeight > 2) {
    throw new Error('Weekend preference must be between 1 and 2.')
  }

  const payday = getNextPaydayDate(today, paydayDay)
  const dayCount = daysBetween(today, payday)
  const firstDay = dateFromString(today)
  const historical = historicalWeights(transactions)
  const schedule = Array.from({ length: dayCount }, (_, index) => {
    const date = new Date(firstDay.getTime() + index * DAY_MS)
    const weekday = date.getUTCDay()
    const historicalFactor = historical?.[weekday] ?? 1
    const isWeekend = weekday === 0 || weekday === 6
    const upcomingCommitment = reservations.some((reservation) => {
      const daysUntilDue = daysBetween(dateString(date), reservation.dueOn)
      return daysUntilDue >= 0 && daysUntilDue <= 1
    })
    const weight = DEFAULT_WEEKDAY_WEIGHTS[weekday]
      * historicalFactor
      * (isWeekend ? weekendWeight : 1)
      * (upcomingCommitment ? 0.7 : 1)
    return { date: dateString(date), weekday, weight }
  })

  const allocations = distributeCents(toCents(balance), schedule.map((day) => day.weight))
  const days = schedule.map((day, index) => ({
    date: day.date,
    weekday: weekdayName(dateFromString(day.date)),
    category: spendingCategory(day.weekday),
    allocation: allocations[index] / 100,
    weight: day.weight,
  }))

  return {
    payday,
    days,
    totalAllocated: allocations.reduce((sum, amount) => sum + amount, 0) / 100,
    daysUntilPayday: dayCount,
    usedHistoricalPattern: historical !== null,
  }
}

export function distributeSmartSpendAmount(amount: number, weights: number[]): number[] {
  return distributeCents(toCents(amount), weights).map((value) => value / 100)
}

export function getDiscretionarySpendByDate(
  transactions: SmartSpendTransaction[],
  budgets: SmartSpendBudget[],
  currentBudgetMonth: string,
): Record<string, number> {
  const remainingBudget = new Map(
    budgets.map((budget) => [budget.categoryId, toCents(budget.amount)]),
  )
  const spendByDate = new Map<string, number>()
  const expenses = transactions
    .filter((transaction) => transaction.direction === 'expense' && Number.isFinite(transaction.amount) && transaction.amount > 0)
    .slice()
    .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt))

  for (const transaction of expenses) {
    const date = transactionLagosDate(transaction.occurredAt)
    let discretionaryCents = toCents(transaction.amount)
    const transactionMonth = date.slice(0, 7)
    if (transactionMonth === currentBudgetMonth && transaction.categoryId) {
      const availableBudgetCents = remainingBudget.get(transaction.categoryId)
      if (availableBudgetCents !== undefined) {
        const coveredCents = Math.min(availableBudgetCents, discretionaryCents)
        remainingBudget.set(transaction.categoryId, availableBudgetCents - coveredCents)
        discretionaryCents -= coveredCents
      }
    }
    if (discretionaryCents > 0) {
      spendByDate.set(date, (spendByDate.get(date) ?? 0) + discretionaryCents)
    }
  }
  return Object.fromEntries([...spendByDate].map(([date, cents]) => [date, cents / 100]))
}

export function constrainSmartSpendAllocations(
  dates: string[],
  allocationByDate: Record<string, number>,
  maximumTotal: number,
): { allocations: Record<string, number>; wasReduced: boolean } {
  const maxCents = Math.max(toCents(maximumTotal), 0)
  const values = dates.map((date) => {
    const amount = allocationByDate[date] ?? 0
    if (!Number.isFinite(amount) || amount < 0) throw new Error('Daily allocations must be zero or more.')
    return toCents(amount)
  })
  const total = values.reduce((sum, amount) => sum + amount, 0)
  if (total <= maxCents) {
    return {
      allocations: Object.fromEntries(dates.map((date, index) => [date, values[index] / 100])),
      wasReduced: false,
    }
  }

  const reduced = distributeCents(maxCents, values)
  return {
    allocations: Object.fromEntries(dates.map((date, index) => [date, reduced[index] / 100])),
    wasReduced: true,
  }
}

export function recalculateSmartSpendAllocations(
  dates: string[],
  planned: Record<string, number>,
  spendingByDate: Record<string, number>,
  weights: number[],
  safeBalance: number,
  today: string,
  planStart: string | null,
): { allocations: Record<string, number>; wasReduced: boolean } {
  const proposed = Object.fromEntries(dates.map((date) => [date, planned[date] ?? 0]))
  if (dates.includes(today)) {
    const spentToday = spendingByDate[today] ?? 0
    proposed[today] = Math.max(proposed[today] - spentToday, 0)
  }

  const scheduledTotal = sumSmartSpendAllocations(proposed)
  const balanceRemainder = Math.max(safeBalance - scheduledTotal, 0)
  if (planStart && today > planStart && balanceRemainder > 0) {
    const carriedAmounts = distributeSmartSpendAmount(balanceRemainder, weights)
    dates.forEach((date, index) => {
      proposed[date] += carriedAmounts[index] ?? 0
    })
  }

  return constrainSmartSpendAllocations(dates, proposed, Math.max(safeBalance, 0))
}

export function sumSmartSpendAllocations(allocations: Record<string, number>): number {
  return Object.values(allocations).reduce((total, amount) => total + toCents(amount), 0) / 100
}

export function formatLagosDate(value: string, options: Intl.DateTimeFormatOptions = {}): string {
  return new Intl.DateTimeFormat('en-NG', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    ...options,
  }).format(dateFromString(value))
}

export function transactionLagosDate(value: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value))
}
