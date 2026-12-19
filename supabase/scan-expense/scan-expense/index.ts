import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-scan-mode',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const allowedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const maximumImageBytes = 5 * 1024 * 1024
const maximumImageBase64Length = Math.ceil(maximumImageBytes * 4 / 3)

type ExpenseExtraction = {
  is_expense: boolean
  amount: number | null
  currency: 'NGN'
  merchant_or_description: string | null
  date: string | null
  category: string
  confidence: number
  notes: string | null
}

type BudgetExtraction = {
  amount: number | null
  currency: 'NGN'
  category: string
  budget_month: string | null
  confidence: number
  notes: string | null
}

function response(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function usageDateInLagos(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

function hasExpectedImageSignature(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (mimeType === 'image/png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  }
  if (mimeType === 'image/webp') {
    return String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
      && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
  }
  return false
}

function parseNairaAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null
  if (typeof value !== 'string') return null
  const normalized = value.trim().replace(/,/g, '')
  const match = /^(?:(?:NGN|₦|N)\s*)?(\d+(?:\.\d+)?|\.\d+)\s*([kK])?\s*(?:NGN)?$/i.exec(normalized)
  if (!match) return null
  const amount = Number(match[1]) * (match[2] ? 1000 : 1)
  return Number.isFinite(amount) && amount > 0 ? amount : null
}

function normalizeExtraction(value: unknown, allowedCategories: Set<string>): ExpenseExtraction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const result = value as Record<string, unknown>
  const amount = result.amount === null ? null : parseNairaAmount(result.amount)
  const validDate = result.date === null
    || (typeof result.date === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(result.date)
      && !Number.isNaN(Date.parse(`${result.date}T00:00:00Z`))
      && new Date(`${result.date}T00:00:00Z`).toISOString().slice(0, 10) === result.date)
  if (!(result.amount === null || amount !== null)) return null
  if (
    typeof result.is_expense !== 'boolean'
    || result.currency !== 'NGN'
    || !(typeof result.merchant_or_description === 'string' || result.merchant_or_description === null)
    || !validDate
    || typeof result.category !== 'string'
    || !allowedCategories.has(result.category)
    || typeof result.confidence !== 'number'
    || !Number.isFinite(result.confidence)
    || result.confidence < 0
    || result.confidence > 1
    || !(typeof result.notes === 'string' || result.notes === null)
  ) return null
  return { ...result, amount } as ExpenseExtraction
}

function normalizeBudgetExtraction(value: unknown, allowedCategories: Set<string>): BudgetExtraction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const result = value as Record<string, unknown>
  const amount = result.amount === null ? null : parseNairaAmount(result.amount)
  const validMonth = result.budget_month === null
    || (typeof result.budget_month === 'string'
      && /^\d{4}-(0[1-9]|1[0-2])$/.test(result.budget_month))

  if (!(result.amount === null || amount !== null)) return null
  if (
    result.currency !== 'NGN'
    || typeof result.category !== 'string'
    || !allowedCategories.has(result.category)
    || !validMonth
    || typeof result.confidence !== 'number'
    || !Number.isFinite(result.confidence)
    || result.confidence < 0
    || result.confidence > 1
    || !(typeof result.notes === 'string' || result.notes === null)
  ) return null

  return { ...result, amount } as BudgetExtraction
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return response({ error: 'Method not allowed.' }, 405)

  const authorization = request.headers.get('Authorization')
  const token = authorization?.replace(/^Bearer\s+/i, '')
  const mode = request.headers.get('x-scan-mode') ?? 'expense'
  if (mode !== 'expense' && mode !== 'budget') {
    return response({ error: 'This scan type is not supported.' }, 400)
  }
  const manualEntryInstruction = mode === 'budget'
    ? 'Please enter the budget manually.'
    : 'Please enter the expense manually.'
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const openAiKey = Deno.env.get('OPENAI_API_KEY')
  if (!token || !supabaseUrl || !supabaseAnonKey || !serviceRoleKey || !openAiKey) {
    return response({ error: `The scan service is not configured. ${manualEntryInstruction}` }, 503)
  }
  const mimeType = request.headers.get('content-type')?.split(';')[0].trim() ?? ''
  if (!allowedMimeTypes.has(mimeType)) {
    return response({ error: 'Choose a JPG, PNG, or WebP image.' }, 415)
  }

  let imageBytes: Uint8Array
  try {
    imageBytes = new Uint8Array(await request.arrayBuffer())
  } catch {
    return response({ error: `This image could not be read. Try another image or enter manually. ${manualEntryInstruction}` }, 400)
  }
  if (imageBytes.length === 0 || imageBytes.length > maximumImageBytes) {
    return response({ error: 'Images must be smaller than 5 MB.' }, 413)
  }
  if (!hasExpectedImageSignature(imageBytes, mimeType)) {
    return response({ error: 'The selected file does not match its image type.' }, 415)
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: { user }, error: userError } = await userClient.auth.getUser(token)
  if (userError || !user) return response({ error: 'Please sign in again before scanning.' }, 401)

  const { data: categoryRows, error: categoryError } = await userClient
    .from('categories')
    .select('name,group_name,category_type')
    .eq('category_type', 'expense')
    .is('archived_at', null)
  if (categoryError) {
    return response({ error: `Expense categories could not be loaded. ${manualEntryInstruction}` }, 503)
  }

  const categories = [...new Set((categoryRows ?? []).map((category) => category.name))]
  const otherCategory = categories.find((category) => category.toLocaleLowerCase() === 'other')
    ?? categories.find((category) => /miscellaneous|other expense/i.test(category))
  const promptCategories = [...categories]
  if (!promptCategories.some((category) => category.toLocaleLowerCase() === 'other')) {
    promptCategories.push('Other')
  }
  const allowedCategories = new Set(promptCategories)

  const configuredLimit = Number(Deno.env.get('EXPENSE_SCAN_DAILY_LIMIT') ?? '10')
  const dailyLimit = Number.isInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : 10
  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: quotaAllowed, error: quotaError } = await serviceClient.rpc('consume_expense_scan_quota', {
    p_user_id: user.id,
    p_usage_date: usageDateInLagos(),
    p_daily_limit: dailyLimit,
  })
  if (quotaError) {
    return response({ error: 'The scan limit could not be checked. Please try again later.' }, 503)
  }
  if (quotaAllowed !== true) {
    return response({ error: `You have reached today’s scan limit of ${dailyLimit}. ${manualEntryInstruction}` }, 429)
  }

  const systemPrompt = mode === 'budget'
    ? `You read images of Nigerian monthly budget plans and allocation notes. Extract a proposed monthly budget and return ONLY valid JSON, no extra text, in this exact format:
{
  "amount": number or null,
  "currency": "NGN",
  "category": one of [${promptCategories.map((category) => JSON.stringify(category)).join(', ')}],
  "budget_month": "YYYY-MM" or null,
  "confidence": number between 0 and 1,
  "notes": string or null
}
Rules: Extract an amount only when the image explicitly shows an intended budget, spending limit, or planned allocation. Do not treat an amount paid on a receipt, transfer, or debit alert as a budget. Never guess an amount. If no planned budget amount is clear, set amount to null and lower confidence. Use the user's existing expense category names; if none fits, use "Other". If no month is shown, set budget_month to null. Amounts are in Naira unless clearly stated otherwise.`
    : `You read images of financial transactions from Nigeria: bank transfer screenshots, debit alert messages, POS slips, and receipts. Extract the expense and return ONLY valid JSON, no extra text, in this exact format:
{
  "is_expense": true or false,
  "amount": number or null,
  "currency": "NGN",
  "merchant_or_description": string or null,
  "date": "YYYY-MM-DD" or null,
  "category": one of [${promptCategories.map((category) => JSON.stringify(category)).join(', ')}],
  "confidence": number between 0 and 1,
  "notes": string or null
}
Rules: Only extract money the person SPENT (debits). If the image shows money received (credit), set is_expense to false. Never guess an amount. If you cannot read it clearly, set amount to null and lower the confidence. Amounts are in Naira unless clearly stated otherwise. If no listed category fits, use "Other".`

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 25_000)
  try {
    let binary = ''
    const chunkSize = 0x8000
    for (let offset = 0; offset < imageBytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...imageBytes.subarray(offset, offset + chunkSize))
    }
    const imageBase64 = btoa(binary)
    if (imageBase64.length > maximumImageBase64Length + 8) {
      return response({ error: 'Images must be smaller than 5 MB.' }, 413)
    }

    const aiResponse = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${openAiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: Deno.env.get('OPENAI_VISION_MODEL') ?? 'gpt-4o-mini',
        temperature: 0,
        max_tokens: 500,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: mode === 'budget'
                  ? 'Extract only the planned budget details from this image.'
                  : 'Extract the transaction details from this image.',
              },
              {
                type: 'image_url',
                image_url: { url: `data:${mimeType};base64,${imageBase64}`, detail: 'high' },
              },
            ],
          },
        ],
      }),
    })
    if (!aiResponse.ok) {
      return response({ error: `The image could not be scanned right now. Please try again or enter manually. ${manualEntryInstruction}` }, 502)
    }

    const aiResult = await aiResponse.json()
    const content = aiResult?.choices?.[0]?.message?.content
    if (typeof content !== 'string') {
      return response({ error: `The image could not be read clearly. ${manualEntryInstruction}` }, 422)
    }

    let extraction: unknown
    try {
      extraction = JSON.parse(content)
    } catch {
      return response({ error: `The image could not be read clearly. ${manualEntryInstruction}` }, 422)
    }
    const normalizedExtraction = mode === 'budget'
      ? normalizeBudgetExtraction(extraction, allowedCategories)
      : normalizeExtraction(extraction, allowedCategories)
    if (!normalizedExtraction) {
      return response({ error: `The extracted details were incomplete. ${manualEntryInstruction}` }, 422)
    }
    if (normalizedExtraction.category === 'Other' && otherCategory) {
      normalizedExtraction.category = otherCategory
    }

    return response({ extraction: normalizedExtraction })
  } catch {
    return response({ error: `The scan service timed out or could not connect. ${manualEntryInstruction}` }, 502)
  } finally {
    clearTimeout(timeout)
  }
})
