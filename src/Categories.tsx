import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'

export type CategoryRecord = {
  id: string
  user_id: string | null
  category_type: 'expense' | 'savings'
  name: string
  group_name: string
  archived_at: string | null
  spending_limit: number | null
}

type CategoryManagerProps = {
  session: Session
  onClose: () => void
  onCategoriesChange: (categories: CategoryRecord[]) => void
}

const categoryGroups = [
  'Food & Drinks',
  'Transport',
  'Housing',
  'Utilities',
  'Shopping',
  'Health',
  'Education',
  'Data & Internet',
  'Entertainment',
  'Personal Care',
  'Family',
  'Financial',
  'Savings',
  'Gifts & Donations',
  'Travel',
  'Business',
  'Other',
]

export function CategoryManager({ session, onClose, onCategoriesChange }: CategoryManagerProps) {
  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [group, setGroup] = useState(categoryGroups[0])
  const [limit, setLimit] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const availableGroups = useMemo(
    () => [...new Set([...categoryGroups, ...categories.filter((category) => category.user_id !== null).map((category) => category.group_name)])],
    [categories],
  )

  const loadCategories = useCallback(async () => {
    const [{ data: categoryData, error: categoryError }, { data: limitData, error: limitError }] =
      await Promise.all([
        supabase
          .from('categories')
          .select('id,user_id,category_type,name,group_name,archived_at')
          .order('group_name')
          .order('name'),
        supabase
          .from('category_spending_limits')
          .select('category_id,amount')
          .eq('user_id', session.user.id),
      ])

    if (categoryError || limitError) {
      setError(categoryError?.message ?? limitError?.message ?? 'Could not load categories.')
      setLoading(false)
      return
    }

    const limits = new Map(
      (limitData ?? []).map((item) => [item.category_id, Number(item.amount)]),
    )
    const records: CategoryRecord[] = (categoryData ?? []).map((category) => ({
      ...category,
      spending_limit: limits.get(category.id) ?? null,
    }))
    setCategories(records)
    onCategoriesChange(records)
    setLoading(false)
  }, [onCategoriesChange, session.user.id])

  useEffect(() => {
    let active = true
    const timeout = window.setTimeout(() => {
      if (!active) return
      setError('Loading categories timed out. You can continue using Trackaa.')
      setLoading(false)
    }, 8000)
    const timer = window.setTimeout(() => {
      void loadCategories().catch((loadError: unknown) => {
        if (!active) return
        setError(loadError instanceof Error ? loadError.message : 'Could not load categories.')
        setLoading(false)
      }).finally(() => window.clearTimeout(timeout))
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
      window.clearTimeout(timeout)
    }
  }, [loadCategories])

  const visibleCategories = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase()
    return categories.filter((category) => {
      const archivedMatch = showArchived || !category.archived_at
      const queryMatch =
        !normalizedQuery ||
        category.name.toLocaleLowerCase().includes(normalizedQuery) ||
        category.group_name.toLocaleLowerCase().includes(normalizedQuery)
      return archivedMatch && queryMatch
    })
  }, [categories, query, showArchived])

  function startEditing(category?: CategoryRecord) {
    setError('')
    setNotice('')
    setEditingId(category?.id ?? null)
    setName(category?.user_id ? category.name : '')
    setGroup(category?.group_name ?? categoryGroups[0])
    setLimit(category?.spending_limit?.toString() ?? '')
  }

  async function saveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    const normalizedName = name.trim()
    const parsedLimit = limit.trim() ? Number(limit) : null

    if (normalizedName.includes('/')) {
      setError('Category names cannot contain a slash.')
      return
    }
    if (limit.trim() && (!Number.isFinite(parsedLimit) || parsedLimit === null || parsedLimit <= 0)) {
      setError('Enter a spending limit greater than zero, or leave it empty to remove the limit.')
      return
    }

    setBusy(true)
    try {
      let categoryId = editingId
      const existing = editingId ? categories.find((item) => item.id === editingId) : undefined

      if (!editingId) {
        if (!normalizedName) {
          setError('Enter a category name.')
          return
        }
        const { data, error: insertError } = await supabase
          .from('categories')
          .insert({
            user_id: session.user.id,
            name: normalizedName,
            group_name: group,
          })
          .select('id')
          .single()
        if (insertError) throw insertError
        categoryId = data.id
      } else if (existing?.user_id) {
        if (!normalizedName) {
          setError('Enter a category name.')
          return
        }
        const { error: updateError } = await supabase
          .from('categories')
          .update({ name: normalizedName, group_name: group })
          .eq('id', editingId)
          .eq('user_id', session.user.id)
        if (updateError) throw updateError
      }

      if (!categoryId) throw new Error('Could not identify the selected category.')

      if (parsedLimit === null) {
        const { error: deleteError } = await supabase
          .from('category_spending_limits')
          .delete()
          .eq('user_id', session.user.id)
          .eq('category_id', categoryId)
        if (deleteError) throw deleteError
      } else {
        const { error: limitError } = await supabase
          .from('category_spending_limits')
          .upsert(
            { user_id: session.user.id, category_id: categoryId, amount: parsedLimit },
            { onConflict: 'user_id,category_id' },
          )
        if (limitError) throw limitError
      }

      setNotice(editingId ? 'Category settings saved.' : 'Category created.')
      setEditingId(null)
      setName('')
      setLimit('')
      await loadCategories()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save this category.')
    } finally {
      setBusy(false)
    }
  }

  async function toggleArchive(category: CategoryRecord) {
    setError('')
    setNotice('')
    setBusy(true)
    const { error: archiveError } = await supabase
      .from('categories')
      .update({ archived_at: category.archived_at ? null : new Date().toISOString() })
      .eq('id', category.id)
      .eq('user_id', session.user.id)

    if (archiveError) {
      setError(archiveError.message)
    } else {
      setNotice(category.archived_at ? 'Category restored.' : 'Category archived. Existing transactions keep their category history.')
      await loadCategories()
    }
    setBusy(false)
  }

  const categoriesByGroup = useMemo(() => {
    const grouped = new Map<string, CategoryRecord[]>()
    for (const category of visibleCategories) {
      const groupCategories = grouped.get(category.group_name) ?? []
      groupCategories.push(category)
      grouped.set(category.group_name, groupCategories)
    }
    return grouped
  }, [visibleCategories])

  return (
    <div className="category-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="category-manager" role="dialog" aria-modal="true" aria-labelledby="category-manager-title">
        <header className="category-manager-heading">
          <div>
            <p className="section-kicker">MAKE IT YOURS</p>
            <h2 id="category-manager-title">Manage categories</h2>
            <p>Defaults are ready to use. Your custom categories stay private to your account.</p>
          </div>
          <button className="icon-button close-button" aria-label="Close category manager" onClick={onClose}>×</button>
        </header>

        {error && <p className="category-feedback category-feedback-error" role="alert">{error}</p>}
        {notice && <p className="category-feedback" role="status">{notice}</p>}

        <form className="category-form" onSubmit={saveCategory}>
          <h3>{editingId ? 'Category settings' : 'Add a custom category'}</h3>
          {!editingId && <p className="category-form-hint">Names must be unique in your account and cannot contain “/”.</p>}
          <div className="category-form-fields">
            {!editingId && (
              <>
                <label htmlFor="custom-category-name">Category name</label>
                <input id="custom-category-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required placeholder="e.g. Pet care" />
                <label htmlFor="custom-category-group">Group</label>
                <select id="custom-category-group" value={group} onChange={(event) => setGroup(event.target.value)}>
                  {availableGroups.map((item) => <option key={item}>{item}</option>)}
                </select>
              </>
            )}
            {editingId && categories.find((item) => item.id === editingId)?.user_id && (
              <>
                <label htmlFor="edit-category-name">Category name</label>
                <input id="edit-category-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required />
                <label htmlFor="edit-category-group">Group</label>
                <select id="edit-category-group" value={group} onChange={(event) => setGroup(event.target.value)}>
                  {availableGroups.map((item) => <option key={item}>{item}</option>)}
                </select>
              </>
            )}
            {categories.find((category) => category.id === editingId)?.category_type !== 'savings' && (
              <>
                <label htmlFor="category-limit">Monthly spending warning (₦)</label>
                <input id="category-limit" type="number" min="0.01" step="0.01" value={limit} onChange={(event) => setLimit(event.target.value)} placeholder="Optional" />
              </>
            )}
          </div>
          <div className="category-form-actions">
            <button className="button button-primary" type="submit" disabled={busy}>{busy ? 'Saving…' : editingId ? 'Save changes' : 'Create category'}</button>
            {editingId && <button className="category-cancel-button" type="button" onClick={() => startEditing()}>Cancel</button>}
          </div>
        </form>

        <div className="category-list-toolbar">
          <input aria-label="Search categories" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search categories" />
          <label><input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} /> Show archived</label>
        </div>

        <div className="category-manager-list">
          {loading && <p className="category-empty">Loading your categories…</p>}
          {!loading && visibleCategories.length === 0 && <p className="category-empty">No categories match your search.</p>}
          {[...categoriesByGroup.entries()].map(([groupName, groupCategories]) => (
            <details className="category-group" key={groupName} open={Boolean(query)}>
              <summary>{groupName}<span>{groupCategories.length}</span></summary>
              <div className="category-group-items">
                {groupCategories.map((category) => (
                  <div className={`category-manager-row${category.archived_at ? ' is-archived' : ''}`} key={category.id}>
                    <span><strong>{category.name}</strong><small>{category.user_id ? 'Custom' : 'Default'}{category.archived_at ? ' · Archived' : ''}</small></span>
                    <span className="category-manager-limit">{category.spending_limit ? `₦${category.spending_limit.toLocaleString('en-NG')}` : 'No limit'}</span>
                    <button type="button" disabled={busy} onClick={() => startEditing(category)}>Edit</button>
                    {category.user_id && (
                      <button type="button" disabled={busy} onClick={() => void toggleArchive(category)}>
                        {category.archived_at ? 'Restore' : 'Archive'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </details>
          ))}
        </div>
        <footer className="category-manager-footer">Archived or deleted categories do not erase their historical transactions.</footer>
      </section>
    </div>
  )
}
