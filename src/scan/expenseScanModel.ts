export type ScanCategory = {
  id: string
  name: string
  groupName: string
}

export type ScannedExpense = {
  amount: number
  description: string
  categoryId: string
  occurredAt: string
}

export type ExpenseExtraction = {
  is_expense: boolean
  amount: number | null
  currency: 'NGN'
  merchant_or_description: string | null
  date: string | null
  category: string
  confidence: number
  notes: string | null
}

export function parseNairaAmount(value: string | number | null): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null
  }
  if (value === null) return null

  const normalized = value.trim().replace(/,/g, '')
  const match = /^(?:(?:NGN|₦|N)\s*)?(\d+(?:\.\d+)?|\.\d+)\s*([kK])?\s*(?:NGN)?$/i.exec(normalized)
  if (!match) return null
  const amount = Number(match[1]) * (match[2] ? 1000 : 1)
  return Number.isFinite(amount) && amount > 0 ? amount : null
}

export function parseExpenseExtraction(value: unknown): ExpenseExtraction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const result = value as Record<string, unknown>
  const amount = typeof result.amount === 'string' ? parseNairaAmount(result.amount) : result.amount
  const validDate = result.date === null
    || (typeof result.date === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(result.date)
      && !Number.isNaN(Date.parse(`${result.date}T00:00:00Z`))
      && new Date(`${result.date}T00:00:00Z`).toISOString().slice(0, 10) === result.date)
  const validAmount = result.amount === null
    || (typeof amount === 'number' && Number.isFinite(amount) && amount > 0)

  if (
    typeof result.is_expense !== 'boolean'
    || !validAmount
    || result.currency !== 'NGN'
    || !(typeof result.merchant_or_description === 'string' || result.merchant_or_description === null)
    || !validDate
    || typeof result.category !== 'string'
    || !Number.isFinite(result.confidence)
    || typeof result.confidence !== 'number'
    || result.confidence < 0
    || result.confidence > 1
    || !(typeof result.notes === 'string' || result.notes === null)
  ) {
    return null
  }

  return { ...result, amount } as ExpenseExtraction
}

export function findSuggestedCategory(
  suggestedName: string,
  categories: ScanCategory[],
): ScanCategory | null {
  const normalized = suggestedName.trim().toLocaleLowerCase()
  const exact = categories.find((category) => category.name.trim().toLocaleLowerCase() === normalized)
  if (exact) return exact

  if (normalized === 'other') {
    return categories.find((category) => category.name.trim().toLocaleLowerCase() === 'other')
      ?? categories.find((category) => category.groupName.trim().toLocaleLowerCase() === 'other')
      ?? categories.find((category) => /miscellaneous|other expense/i.test(category.name))
      ?? null
  }

  return null
}
