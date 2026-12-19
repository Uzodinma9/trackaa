import { useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import {
  findSuggestedCategory,
  parseExpenseExtraction,
  parseNairaAmount,
  type ScanCategory,
  type ScannedExpense,
} from './expenseScanModel'
import './ScanExpense.css'

const MAX_FILE_SIZE = 5 * 1024 * 1024
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MIN_CONFIDENCE = 0.65
const SCAN_TIMEOUT_MS = 30_000

type ScanExpenseProps = {
  categories: ScanCategory[]
  onClose: () => void
  onConfirm: (expense: ScannedExpense) => Promise<void>
  onManualEntry: () => void
}

function toLocalDateTime(date: string | null): string {
  if (!date) {
    const now = new Date()
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset())
    return now.toISOString().slice(0, 16)
  }
  return `${date}T12:00`
}

export function ScanExpense({ categories, onClose, onConfirm, onManualEntry }: ScanExpenseProps) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [fileName, setFileName] = useState('')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [occurredAt, setOccurredAt] = useState('')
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
        throw new Error(serverMessage || 'The scan service could not complete this request. Try again or enter the expense manually.')
      }

      const extraction = parseExpenseExtraction(data?.extraction)
      if (!extraction) throw new Error('We could not read this image clearly. Please enter the expense manually.')
      if (!extraction.is_expense) {
        throw new Error('This looks like money received, not an expense. Enter the details manually if needed.')
      }
      if (extraction.amount === null || extraction.confidence < MIN_CONFIDENCE) {
        throw new Error('We could not read the amount confidently. Please enter the expense manually.')
      }

      const suggestedCategory = findSuggestedCategory(extraction.category, categories)
      setAmount(String(parseNairaAmount(extraction.amount) ?? ''))
      setDescription(extraction.merchant_or_description?.trim() ?? '')
      setCategoryId(suggestedCategory?.id ?? '')
      setOccurredAt(toLocalDateTime(extraction.date))
      setReviewReady(true)
    } catch (scanError) {
      const message = scanError instanceof Error ? scanError.message : ''
      setError(/abort|timeout|timed out/i.test(message)
        ? 'The scan took too long. Check your connection or enter the expense manually.'
        : message.startsWith('We could not')
          || message.startsWith('This looks')
          || message.startsWith('You have reached')
          || message.startsWith('The scan service')
          || message.startsWith('Please sign in')
          ? message
          : 'Could not connect to the scan service. Try again or enter the expense manually.')
    } finally {
      setBusy(false)
    }
  }

  async function confirmExpense() {
    const parsedAmount = parseNairaAmount(amount)
    const category = categories.find((item) => item.id === categoryId)
    if (!parsedAmount || !description.trim() || !category || !occurredAt) {
      setError('Check the amount, description, category, and date before confirming.')
      return
    }

    setSaving(true)
    setError('')
    try {
      await onConfirm({
        amount: parsedAmount,
        description: description.trim(),
        categoryId: category.id,
        occurredAt,
      })
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save this expense. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="scan-expense-backdrop" role="presentation">
      <section className="scan-expense-panel" role="dialog" aria-modal="true" aria-labelledby="scan-expense-title">
        <header className="scan-expense-header">
          <div>
            <p className="section-kicker">SCAN OR UPLOAD</p>
            <h2 id="scan-expense-title">{reviewReady ? 'Review expense details' : 'Scan an expense'}</h2>
          </div>
          <button type="button" className="icon-button" aria-label="Close scan" onClick={onClose} disabled={busy || saving}>×</button>
        </header>

        {!reviewReady ? (
          <>
            <p className="scan-expense-copy">Choose a transfer screenshot, debit alert, POS slip, or receipt. Nothing is saved until you confirm the extracted details.</p>
            <button
              type="button"
              className="scan-expense-picker"
              onClick={() => fileInput.current?.click()}
              disabled={busy}
            >
              <strong>{busy ? 'Reading image…' : 'Take photo or choose image'}</strong>
              <span>JPG, PNG, or WebP · up to 5 MB</span>
            </button>
            <input
              ref={fileInput}
              className="scan-expense-file"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              onChange={(event) => {
                void scanFile(event.currentTarget.files?.[0])
                event.currentTarget.value = ''
              }}
            />
            {fileName && <p className="scan-expense-filename">{fileName}</p>}
            {busy && <p className="scan-expense-status" role="status">Checking the image securely…</p>}
          </>
        ) : (
          <div className="scan-expense-fields">
            <label>
              <span>Amount (₦)</span>
              <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
            </label>
            <label>
              <span>Merchant or description</span>
              <input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={120} />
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
              <span>Date and time</span>
              <input type="datetime-local" value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} />
            </label>
          </div>
        )}

        {error && <p className="scan-expense-error" role="alert">{error}</p>}
        <footer className="scan-expense-actions">
          {!reviewReady ? (
            <>
              {error && <button type="button" className="button button-primary" onClick={onManualEntry}>Enter manually</button>}
              <button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>Cancel</button>
            </>
          ) : (
            <>
              <button type="button" className="button button-secondary" onClick={onManualEntry} disabled={saving}>Edit manually instead</button>
              <button type="button" className="button button-primary" onClick={() => void confirmExpense()} disabled={saving}>
                {saving ? 'Saving…' : 'Confirm and save expense'}
              </button>
            </>
          )}
        </footer>
      </section>
    </div>
  )
}
