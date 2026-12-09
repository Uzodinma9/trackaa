export type MonthlyBudgetInput = {
  categoryId: string | null
  category: string
  amount: number
}

export type FinancialCategory = {
  id: string
  name: string
  category_type: 'expense' | 'savings'
  archived_at: string | null
}

export type FinancialTransaction = {
  categoryId: string | null
  category: string
  amount: number
  direction: 'income' | 'expense' | 'savings'
}

export type CommitmentReservation = {
  categoryId: string | null
  categoryName: string
  dueOn: string
  amount: number
}

export type MonthlyBudgetLine = MonthlyBudgetInput & {
  resolvedCategoryId: string
  spent: number
  remaining: number
  unspent: number
  percentage: number
  excess: number
  status: 'on-track' | 'approaching' | 'reached' | 'exceeded'
}

export type MonthlyBudgetSummary = {
  lines: MonthlyBudgetLine[]
  totalBudget: number
  budgetSpent: number
  totalRemaining: number
  unspentAllocations: number
}

export type SafeToSpendCalculation = {
  trackedMoney: number
  reservedMoney: number
  budgetRemaining: number
  commitmentReserveOutsideBudgets: number
  safeToSpend: number
}

type CommitmentPeriodInput = {
  id: string
  category_id: string | null
  category_name: string
  period_start: string
  due_on: string
  amount_due: number
  status: 'open' | 'cancelled'
}

export type CommitmentForecastInput = {
  amount: number
  frequency: 'once' | 'monthly'
  first_due_on: string
  ends_on: string | null
  status: 'active' | 'cancelled'
}

type CommitmentPaymentInput = {
  commitment_period_id: string
  amount: number
  unlinked_at: string | null
}

type CommitmentWaiverInput = {
  commitment_period_id: string
  amount_released: number
}

function toKobo(amount: number): number {
  if (!Number.isFinite(amount)) throw new Error('A financial amount is not a finite number.')
  return Math.round(amount * 100)
}

function fromKobo(amount: number): number {
  return amount / 100
}

function normalizedName(value: string): string {
  return value.trim().toLocaleLowerCase('en-NG')
}

export function sumMoney(amounts: number[]): number {
  return fromKobo(amounts.reduce((total, amount) => total + toKobo(amount), 0))
}

export function buildMonthlyBudgetSummary(
  budgets: MonthlyBudgetInput[],
  categories: FinancialCategory[],
  transactions: FinancialTransaction[],
): MonthlyBudgetSummary {
  const activeExpenseCategories = categories.filter(
    (category) => category.category_type === 'expense' && !category.archived_at,
  )
  const categoriesByName = new Map<string, FinancialCategory[]>()
  for (const category of activeExpenseCategories) {
    const key = normalizedName(category.name)
    categoriesByName.set(key, [...(categoriesByName.get(key) ?? []), category])
  }

  const lines = budgets.flatMap((budget) => {
    const category = budget.categoryId
      ? activeExpenseCategories.find((item) => item.id === budget.categoryId)
      : categoriesByName.get(normalizedName(budget.category))?.length === 1
        ? categoriesByName.get(normalizedName(budget.category))?.[0]
        : undefined
    if (!category) return []

    const budgetCents = toKobo(budget.amount)
    const spentCents = transactions.reduce((total, transaction) => {
      if (transaction.direction !== 'expense') return total
      const matches = transaction.categoryId
        ? transaction.categoryId === category.id
        : normalizedName(transaction.category) === normalizedName(category.name)
      return total + (matches ? toKobo(transaction.amount) : 0)
    }, 0)
    const remainingCents = budgetCents - spentCents
    const unspentCents = Math.max(remainingCents, 0)
    const percentage = budgetCents > 0 ? (spentCents / budgetCents) * 100 : spentCents > 0 ? 100 : 0
    const status: MonthlyBudgetLine['status'] = budgetCents <= 0
      ? spentCents > 0 ? 'exceeded' : 'on-track'
      : spentCents > budgetCents
        ? 'exceeded'
        : spentCents === budgetCents
          ? 'reached'
          : spentCents * 100 >= budgetCents * 80
            ? 'approaching'
            : 'on-track'

    return [{
      ...budget,
      resolvedCategoryId: category.id,
      spent: fromKobo(spentCents),
      remaining: fromKobo(remainingCents),
      unspent: fromKobo(unspentCents),
      percentage,
      excess: fromKobo(Math.max(spentCents - budgetCents, 0)),
      status,
    }]
  })

  return {
    lines,
    totalBudget: fromKobo(lines.reduce((total, line) => total + toKobo(line.amount), 0)),
    budgetSpent: fromKobo(lines.reduce((total, line) => total + toKobo(line.spent), 0)),
    totalRemaining: fromKobo(lines.reduce((total, line) => total + toKobo(line.remaining), 0)),
    unspentAllocations: fromKobo(lines.reduce((total, line) => total + toKobo(line.unspent), 0)),
  }
}

export function currentMonthStartInLagos(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date)
  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  if (!year || !month) throw new Error('Could not determine the current month in Africa/Lagos.')
  return `${year}-${month}-01`
}

export function outstandingCommitmentAmount(
  amountDue: number,
  periodId: string,
  payments: CommitmentPaymentInput[],
  waivers: CommitmentWaiverInput[],
): number {
  const paidCents = payments.reduce(
    (total, payment) => total + (
      payment.commitment_period_id === periodId && !payment.unlinked_at
        ? toKobo(payment.amount)
        : 0
    ),
    0,
  )
  const waivedCents = waivers.reduce(
    (total, waiver) => total + (
      waiver.commitment_period_id === periodId ? toKobo(waiver.amount_released) : 0
    ),
    0,
  )
  return fromKobo(Math.max(toKobo(amountDue) - paidCents - waivedCents, 0))
}

export function buildOutstandingCommitmentReservations(
  periods: CommitmentPeriodInput[],
  payments: CommitmentPaymentInput[],
  waivers: CommitmentWaiverInput[],
  monthStart = currentMonthStartInLagos(),
): CommitmentReservation[] {
  return periods.flatMap((period) => {
    if (period.status !== 'open' || period.period_start > monthStart) return []
    const amount = outstandingCommitmentAmount(period.amount_due, period.id, payments, waivers)
    return amount > 0
      ? [{ categoryId: period.category_id, categoryName: period.category_name, dueOn: period.due_on, amount }]
      : []
  })
}

export function buildUpcomingCommitmentReservations(
  commitments: CommitmentForecastInput[],
  fromDate: string,
  throughDate: string,
): CommitmentReservation[] {
  if (fromDate > throughDate) return []
  const start = new Date(`${fromDate}T00:00:00.000Z`)
  const end = new Date(`${throughDate}T00:00:00.000Z`)
  const reservations: CommitmentReservation[] = []

  for (const commitment of commitments) {
    if (commitment.status !== 'active') continue
    if (!Number.isFinite(commitment.amount) || commitment.amount <= 0) {
      throw new Error('An upcoming commitment has an invalid amount.')
    }
    const firstDue = new Date(`${commitment.first_due_on}T00:00:00.000Z`)
    if (Number.isNaN(firstDue.getTime())) throw new Error('A commitment has an invalid first due date.')
    const dueDay = firstDue.getUTCDate()
    if (commitment.frequency === 'once') {
      if (firstDue >= start && firstDue <= end) {
        reservations.push({
          categoryId: null,
          categoryName: '',
          dueOn: commitment.first_due_on,
          amount: commitment.amount,
        })
      }
      continue
    }

    let year = start.getUTCFullYear()
    let month = start.getUTCMonth()
    while (Date.UTC(year, month, 1) <= end.getTime()) {
      const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
      const dueDate = new Date(Date.UTC(year, month, Math.min(dueDay, lastDay)))
      const dueOn = dueDate.toISOString().slice(0, 10)
      const endsOn = commitment.ends_on
      if (
        dueDate >= start
        && dueDate <= end
        && dueDate >= firstDue
        && (!endsOn || dueOn <= endsOn)
      ) {
        reservations.push({
          categoryId: null,
          categoryName: '',
          dueOn,
          amount: commitment.amount,
        })
      }
      month += 1
      if (month > 11) {
        month = 0
        year += 1
      }
    }
  }

  return reservations
}

export function calculateSafeToSpend(
  trackedMoney: number,
  rpcReservedMoney: number,
  budgets: MonthlyBudgetSummary,
  reservations: CommitmentReservation[],
): SafeToSpendCalculation | null {
  const reservationTotalCents = reservations.reduce(
    (total, reservation) => total + toKobo(reservation.amount),
    0,
  )
  const rpcReservedCents = toKobo(rpcReservedMoney)
  if (reservationTotalCents !== rpcReservedCents) return null

  const unspentByCategory = new Map<string, number>()
  for (const budget of budgets.lines) {
    unspentByCategory.set(
      budget.resolvedCategoryId,
      (unspentByCategory.get(budget.resolvedCategoryId) ?? 0) + toKobo(budget.unspent),
    )
  }
  const budgetsByName = new Map<string, MonthlyBudgetLine[]>()
  for (const budget of budgets.lines) {
    const key = normalizedName(budget.category)
    budgetsByName.set(key, [...(budgetsByName.get(key) ?? []), budget])
  }

  let coveredReservationCents = 0
  for (const reservation of reservations) {
    const matchingBudget = reservation.categoryId
      ? budgets.lines.find((budget) => budget.resolvedCategoryId === reservation.categoryId)
      : budgetsByName.get(normalizedName(reservation.categoryName))?.length === 1
        ? budgetsByName.get(normalizedName(reservation.categoryName))?.[0]
        : undefined
    if (!matchingBudget) continue

    const remainingCents = unspentByCategory.get(matchingBudget.resolvedCategoryId) ?? 0
    const coveredCents = Math.min(remainingCents, toKobo(reservation.amount))
    coveredReservationCents += coveredCents
    unspentByCategory.set(matchingBudget.resolvedCategoryId, remainingCents - coveredCents)
  }

  const remainingBudgetCents = toKobo(budgets.unspentAllocations)
  const outsideBudgetCommitmentCents = Math.max(rpcReservedCents - coveredReservationCents, 0)
  const trackedCents = toKobo(trackedMoney)

  return {
    trackedMoney: fromKobo(trackedCents),
    reservedMoney: fromKobo(rpcReservedCents),
    budgetRemaining: fromKobo(remainingBudgetCents),
    commitmentReserveOutsideBudgets: fromKobo(outsideBudgetCommitmentCents),
    safeToSpend: fromKobo(trackedCents - remainingBudgetCents - outsideBudgetCommitmentCents),
  }
}
