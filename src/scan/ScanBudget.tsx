import { useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { findSuggestedCategory, parseNairaAmount, type ScanCategory } from './expenseScanModel'
import './ScanBudget.css'

const MAX_FILE_SIZE = 5 * 1024 * 1024
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MIN_CONFIDENCE = 0.65
const SCAN_TIMEOUT_MS = 30_000

export type ScannedBudgetProposal = {
  amount: number
  categoryId: string
  budgetMonth: string
}

type ScanBudgetProps = {
  categories: ScanCategory[]
  defaultBudgetMonth: string
  onClose: () => void
  onUseBudget: (proposal: ScannedBudgetProposal) => void
  onManualEntry: () => void
}

type BudgetExtraction = {
  amount: number | null
  category: string
  budget_month: string | null
  confidence: number
}

function parseBudgetExtraction(value: unknown): BudgetExtraction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const result = value as Record<string, unknown>
  const amount = result.amount === null ? null : parseNairaAmount(
    typeof result.amount === 'string' || typeof result.amount === 'number' ? result.amount : null,
  )
  const validMonth = result.budget_month === null
    || (typeof result.budget_month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(result.budget_month))

  if (
    !(result.amount === null || amount !== null)
    || typeof result.category !== 'string'
    || !validMonth
    || typeof result.confidence !== 'number'
    || !Number.isFinite(result.confidence)
    || result.confidence < 0
    || result.confidence > 1
  ) return null

  return {
    amount,
    category: result.category,
    budget_month: typeof result.budget_month === 'string' ? result.budget_month : null,
    confidence: result.confidence,
  }
}

function getScanErrorMessage(scanError: unknown): string {
  const message = scanError instanceof Error ? scanError.message : ''
  if (/abort|timeout|timed out/i.test(message)) {
    return 'The scan took too long. Check your connection or enter the budget manually.'
  }
  if (message.startsWith('You have reached') || message.startsWith('The scan service')) return message
  return 'Could not connect to the scan service. Try again or enter the budget manually.'
}

export function ScanBudget({
  categories,
  defaultBudgetMonth,
  onClose,
  onUseBudget,
  onManualEntry,
}: ScanBudgetProps) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fileName, setFileName] = useState('')
  const [amount, setAmount] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [budgetMonth, setBudgetMonth] = useState(defaultBudgetMonth)
  const [reviewReady, setReviewReady] = useState(false)

  async function scanFile(file: File | undefined) {
    if (!file) return
    setError('')
    setReviewReady(false)
    setFileName(file.name)
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError('Choose a JPG, PNG, or WebP image.')
      return
    }
    if (file.size === 0 || file.size > MAX_FILE_SIZE) {
      setError('Images must be smaller than 5 MB.')
      return
    }

    setBusy(true)
    try {
      const { data, error: invokeError } = await supabase.functions.invoke<{ extraction: unknown }>('scan-expense', {
        body: file,
        timeout: SCAN_TIMEOUT_MS,
        headers: { 'x-scan-mode': 'budget' },
      })
      if (invokeError) {
        let serverMessage = ''
        try {
          const context = 'context' in invokeError ? invokeError.context : null
          if (context instanceof Response) {
            const body = await context.clone().json() as { error?: unknown }
            if (typeof body.error === 'string') serverMessage = body.error
          }
        } catch {
          serverMessage = ''
        }
        throw new Error(serverMessage || 'The scan service could not complete this request. Enter the budget manually.')
      }

      const result = parseBudgetExtraction(data?.extraction)
      if (!result) throw new Error('We could not read budget details from this image. Enter them manually.')
      if (result.amount === null || result.confidence < MIN_CONFIDENCE) {
        throw new Error('We could not read a planned budget amount confidently. Enter the budget manually.')
      }

      const suggestedCategory = findSuggestedCategory(result.category, categories)
      setAmount(String(result.amount))
      setCategoryId(suggestedCategory?.id ?? '')
      setBudgetMonth(result.budget_month ?? defaultBudgetMonth)
      setReviewReady(true)
    } catch (scanError) {
      const message = scanError instanceof Error ? scanError.message : ''
      setError(message.startsWith('We could not')
        || message.startsWith('You have reached')
        || message.startsWith('The scan service')
        || message.startsWith('Images must')
        || message.startsWith('Choose a JPG')
        || message.startsWith('Could not')
          ? message
          : getScanErrorMessage(scanError))
    } finally {
      setBusy(false)
    }
  }

  function useBudgetDetails() {
    const parsedAmount = parseNairaAmount(amount)
    if (!parsedAmount || !categories.some((category) => category.id === categoryId) || !budgetMonth) {
      setError('Check the amount, category, and month before continuing.')
      return
    }
    onUseBudget({ amount: parsedAmount, categoryId, budgetMonth })
  }

  return (
    <div className="scan-budget-backdrop" role="presentation">
      <section className="scan-budget-panel" role="dialog" aria-modal="true" aria-labelledby="scan-budget-title">
        <header className="scan-budget-header">
          <div>
            <p className="section-kicker">SCAN A BUDGET PLAN</p>
            <h2 id="scan-budget-title">{reviewReady ? 'Review budget details' : 'Scan or upload a budget'}</h2>
          </div>
          <button type="button" className="icon-button" aria-label="Close budget scan" onClick={onClose} disabled={busy}>×</button>
        </header>

        {!reviewReady ? (
          <>
            <p className="scan-budget-copy">Choose an image that shows an intended budget or spending limit. A receipt or debit alert is not treated as a budget. Nothing is saved until you review and save it.</p>
            <button type="button" className="scan-budget-picker" onClick={() => fileInput.current?.click()} disabled={busy}>
              <strong>{busy ? 'Reading image…' : 'Take photo or choose image'}</strong>
              <span>JPG, PNG, or WebP · up to 5 MB</span>
            </button>
            <input
              ref={fileInput}
              className="scan-budget-file"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              onChange={(event) => {
                void scanFile(event.currentTarget.files?.[0])
                event.currentTarget.value = ''
              }}
            />
            {fileName && <p className="scan-budget-filename">{fileName}</p>}
            {busy && <p className="scan-budget-status" role="status">Checking the image securely…</p>}
          </>
        ) : (
          <>
            <div className="scan-budget-fields">
              <label>
                <span>Monthly budget (₦)</span>
                <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
              </label>
              <label>
                <span>Category</span>
                <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)} required>
                  <option value="" disabled>Select a category</option>
                  {categories.map((category) => (
                    <option value={category.id} key={category.id}>{category.groupName} · {category.name}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Budget month</span>
                <input type="month" value={budgetMonth} onChange={(event) => setBudgetMonth(event.target.value)} />
              </label>
            </div>
            <p className="scan-budget-note">Next, review these values in the budget form. They are not saved until you select Save budget.</p>
          </>
        )}

        {error && <p className="scan-budget-error" role="alert">{error}</p>}
        <footer className="scan-budget-actions">
          {!reviewReady ? (
            <>
              {error && <button type="button" className="button button-primary" onClick={onManualEntry}>Enter budget manually</button>}
              <button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>Cancel</button>
            </>
          ) : (
            <>
              <button type="button" className="button button-secondary" onClick={onManualEntry}>Enter manually instead</button>
              <button type="button" className="button button-primary" onClick={useBudgetDetails}>Review in budget form</button>
            </>
          )}
        </footer>
      </section>
    </div>
  )
}
