import { useMemo, useState } from 'react'
import {
  Plus,
  Search,
  Pencil,
  X,
  Utensils,
  Tags,
  Power,
} from 'lucide-react'
import {
  PageHeader,
  LoadingState,
  ErrorState,
  EmptyState,
  StatusBadge,
  DataTable,
} from '../../components/ui'
import type { DataTableColumn } from '../../components/ui'
import { getApiErrorMessage } from '../../lib/api-error'
import { useAuth } from '../auth/useAuth'
import type { MenuCategory, MenuItem } from './types'
import {
  useCreateCategory,
  useCreateMenuItem,
  useDeleteCategory,
  useMenuCategories,
  useMenuItems,
  useUpdateCategory,
  useUpdateMenuAvailability,
  useUpdateMenuItem,
} from './useMenu'

type ItemFormState = {
  category_id: string
  name: string
  description: string
  price: string
  is_available: boolean
  is_active: boolean
}

const emptyItemForm: ItemFormState = {
  category_id: '',
  name: '',
  description: '',
  price: '',
  is_available: true,
  is_active: true,
}

function formatPrice(value: string) {
  const amount = Number(value)
  if (!Number.isFinite(amount)) return value

  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(amount)
}

function Field({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-slate-300">
        {label}
      </span>
      {children}
    </label>
  )
}

const inputClass =
  'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none transition focus:border-orange-400'

export default function MenuPage() {
  const { user } = useAuth()
  const canManage = user?.permissions.includes('menu.manage') ?? false

  const categoriesQuery = useMenuCategories()

  const [selectedCategory, setSelectedCategory] = useState('all')
  const itemsQuery = useMenuItems(
    selectedCategory === 'all' ? undefined : selectedCategory,
  )

  const [search, setSearch] = useState('')
  const [showItemForm, setShowItemForm] = useState(false)
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null)
  const [itemForm, setItemForm] = useState<ItemFormState>(emptyItemForm)

  const [showCategoryForm, setShowCategoryForm] = useState(false)
  const [editingCategory, setEditingCategory] =
    useState<MenuCategory | null>(null)
  const [categoryName, setCategoryName] = useState('')
  const [categoryDescription, setCategoryDescription] = useState('')
  const [categoryOrder, setCategoryOrder] = useState('0')

  const createCategory = useCreateCategory()
  const updateCategory = useUpdateCategory()
  const deleteCategory = useDeleteCategory()
  const createItem = useCreateMenuItem()
  const updateItem = useUpdateMenuItem()
  const updateAvailability = useUpdateMenuAvailability()

  const categories = categoriesQuery.data ?? []
  const items = useMemo(() => itemsQuery.data ?? [], [itemsQuery.data])

  const filteredItems = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return items

    return items.filter((item) =>
      `${item.name} ${item.description ?? ''}`
        .toLowerCase()
        .includes(term),
    )
  }, [items, search])

  function openNewItem() {
    setEditingItem(null)
    setItemForm({
      ...emptyItemForm,
      category_id: selectedCategory === 'all'
        ? categories.find((category) => category.is_active)?.id ?? ''
        : selectedCategory,
    })
    setShowItemForm(true)
  }

  function openEditItem(item: MenuItem) {
    setEditingItem(item)
    setItemForm({
      category_id: item.category_id,
      name: item.name,
      description: item.description ?? '',
      price: item.price,
      is_available: item.is_available,
      is_active: item.is_active,
    })
    setShowItemForm(true)
  }

  async function submitItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const payload = {
      category_id: itemForm.category_id,
      name: itemForm.name.trim(),
      description: itemForm.description.trim() || null,
      price: itemForm.price,
      is_available: itemForm.is_available,
    }

    try {
      if (editingItem) {
        await updateItem.mutateAsync({
          id: editingItem.id,
          payload: {
            ...payload,
            is_active: itemForm.is_active,
          },
        })
      } else {
        await createItem.mutateAsync(payload)
      }

      setShowItemForm(false)
      setEditingItem(null)
      setItemForm(emptyItemForm)
    } catch {
      // Mutation errors are shown in the form.
    }
  }

  function openNewCategory() {
    setEditingCategory(null)
    setCategoryName('')
    setCategoryDescription('')
    setCategoryOrder('0')
    setShowCategoryForm(true)
  }

  function openEditCategory(category: MenuCategory) {
    setEditingCategory(category)
    setCategoryName(category.name)
    setCategoryDescription(category.description ?? '')
    setCategoryOrder(String(category.display_order))
    setShowCategoryForm(true)
  }

  async function submitCategory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const displayOrder = Number(categoryOrder)
    if (!Number.isInteger(displayOrder)) return

    const payload = {
      name: categoryName.trim(),
      description: categoryDescription.trim() || null,
      display_order: displayOrder,
    }

    try {
      if (editingCategory) {
        await updateCategory.mutateAsync({
          id: editingCategory.id,
          payload,
        })
      } else {
        await createCategory.mutateAsync(payload)
      }

      setShowCategoryForm(false)
    } catch {
      // Mutation errors are shown in the form.
    }
  }

  async function toggleCategory(category: MenuCategory) {
    try {
      await updateCategory.mutateAsync({
        id: category.id,
        payload: { is_active: !category.is_active },
      })
    } catch {
      // Query invalidation and server state remain authoritative.
    }
  }

  async function removeCategory(category: MenuCategory) {
    const confirmed = window.confirm(
      `Delete category "${category.name}"? This only works when it contains no menu items.`,
    )
    if (!confirmed) return

    try {
      await deleteCategory.mutateAsync(category.id)
      if (selectedCategory === category.id) {
        setSelectedCategory('all')
      }
    } catch {
      // Error is surfaced below.
    }
  }

  async function toggleAvailability(item: MenuItem) {
    try {
      await updateAvailability.mutateAsync({
        id: item.id,
        is_available: !item.is_available,
      })
    } catch {
      // Server remains authoritative.
    }
  }

  const columns: DataTableColumn<MenuItem>[] = [
    {
      key: 'item',
      header: 'Menu item',
      render: (item) => (
        <div>
          <p className="font-medium text-white">{item.name}</p>
          {item.description && (
            <p className="mt-1 max-w-sm truncate text-xs text-slate-500">
              {item.description}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'price',
      header: 'Price',
      render: (item) => (
        <span className="font-medium tabular-nums text-slate-200">
          {formatPrice(item.price)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (item) => (
        <div className="flex flex-wrap gap-1.5">
          <StatusBadge status={item.is_active ? 'ACTIVE' : 'INACTIVE'} />
          <StatusBadge
            status={item.is_available ? 'AVAILABLE' : 'UNAVAILABLE'}
          />
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (item) => (
        <div className="flex items-center gap-2">
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => openEditItem(item)}
                title="Edit item"
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-700 hover:text-white"
              >
                <Pencil size={16} />
              </button>
              <button
                type="button"
                onClick={() => void toggleAvailability(item)}
                disabled={updateAvailability.isPending}
                title={item.is_available ? 'Mark unavailable' : 'Mark available'}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-700 hover:text-white disabled:opacity-50"
              >
                <Power size={16} />
              </button>
            </>
          )}
        </div>
      ),
    },
  ]

  if (categoriesQuery.isLoading) {
    return <LoadingState message="Loading menu categories..." />
  }

  if (categoriesQuery.isError) {
    return (
      <ErrorState
        message={getApiErrorMessage(categoriesQuery.error)}
        onRetry={() => void categoriesQuery.refetch()}
      />
    )
  }

  return (
    <section>
      <PageHeader
        title="Menu management"
        description="Manage categories, menu items, pricing and availability."
        actions={
          canManage ? (
            <>
              <button
                type="button"
                onClick={openNewCategory}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800"
              >
                <Tags size={16} />
                Add category
              </button>
              <button
                type="button"
                onClick={openNewItem}
                disabled={categories.every((category) => !category.is_active)}
                className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-3 py-2.5 text-sm font-semibold text-white hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus size={17} />
                Add menu item
              </button>
            </>
          ) : undefined
        }
      />

      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <p className="text-sm text-slate-400">Categories</p>
          <p className="mt-2 text-2xl font-semibold text-white">
            {categories.length}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <p className="text-sm text-slate-400">Menu items</p>
          <p className="mt-2 text-2xl font-semibold text-white">
            {itemsQuery.data?.length ?? '—'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <p className="text-sm text-slate-400">Available items</p>
          <p className="mt-2 text-2xl font-semibold text-emerald-400">
            {itemsQuery.data?.filter(
              (item) => item.is_active && item.is_available,
            ).length ?? '—'}
          </p>
        </div>
      </div>

      {showCategoryForm && (
        <form
          onSubmit={(event) => void submitCategory(event)}
          className="mb-6 rounded-xl border border-slate-700 bg-slate-900 p-5"
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold text-white">
              {editingCategory ? 'Edit category' : 'Create category'}
            </h2>
            <button
              type="button"
              onClick={() => setShowCategoryForm(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
            >
              <X size={18} />
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Category name">
              <input
                required
                minLength={2}
                maxLength={100}
                value={categoryName}
                onChange={(event) => setCategoryName(event.target.value)}
                className={inputClass}
                placeholder="e.g. Main course"
              />
            </Field>
            <Field label="Description">
              <input
                value={categoryDescription}
                onChange={(event) => setCategoryDescription(event.target.value)}
                className={inputClass}
                placeholder="Optional description"
              />
            </Field>
            <Field label="Display order">
              <input
                type="number"
                step="1"
                value={categoryOrder}
                onChange={(event) => setCategoryOrder(event.target.value)}
                className={inputClass}
              />
            </Field>
          </div>

          {(createCategory.isError || updateCategory.isError) && (
            <p className="mt-3 text-sm text-red-400">
              {getApiErrorMessage(
                createCategory.error ?? updateCategory.error,
              )}
            </p>
          )}

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCategoryForm(false)}
              className="rounded-lg px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                createCategory.isPending || updateCategory.isPending
              }
              className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-400 disabled:opacity-50"
            >
              Save category
            </button>
          </div>
        </form>
      )}

      {showItemForm && (
        <form
          onSubmit={(event) => void submitItem(event)}
          className="mb-6 rounded-xl border border-slate-700 bg-slate-900 p-5"
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold text-white">
              {editingItem ? 'Edit menu item' : 'Create menu item'}
            </h2>
            <button
              type="button"
              onClick={() => setShowItemForm(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
            >
              <X size={18} />
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Item name">
              <input
                required
                minLength={2}
                maxLength={150}
                value={itemForm.name}
                onChange={(event) =>
                  setItemForm({ ...itemForm, name: event.target.value })
                }
                className={inputClass}
                placeholder="e.g. Paneer tikka"
              />
            </Field>
            <Field label="Category">
              <select
                required
                value={itemForm.category_id}
                onChange={(event) =>
                  setItemForm({
                    ...itemForm,
                    category_id: event.target.value,
                  })
                }
                className={inputClass}
              >
                <option value="">Select category</option>
                {categories
                  .filter((category) => category.is_active)
                  .map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Price (₹)">
              <input
                required
                type="number"
                min="0"
                step="0.01"
                value={itemForm.price}
                onChange={(event) =>
                  setItemForm({ ...itemForm, price: event.target.value })
                }
                className={inputClass}
                placeholder="0.00"
              />
            </Field>
            <Field label="Description">
              <input
                value={itemForm.description}
                onChange={(event) =>
                  setItemForm({
                    ...itemForm,
                    description: event.target.value,
                  })
                }
                className={inputClass}
                placeholder="Optional description"
              />
            </Field>
          </div>

          <div className="mt-4 flex flex-wrap gap-5">
            <label className="flex items-center gap-2 text-sm text-slate-300">
              <input
                type="checkbox"
                checked={itemForm.is_available}
                onChange={(event) =>
                  setItemForm({
                    ...itemForm,
                    is_available: event.target.checked,
                  })
                }
                className="accent-orange-500"
              />
              Available for ordering
            </label>
            {editingItem && (
              <label className="flex items-center gap-2 text-sm text-slate-300">
                <input
                  type="checkbox"
                  checked={itemForm.is_active}
                  onChange={(event) =>
                    setItemForm({
                      ...itemForm,
                      is_active: event.target.checked,
                    })
                  }
                  className="accent-orange-500"
                />
                Active
              </label>
            )}
          </div>

          {(createItem.isError || updateItem.isError) && (
            <p className="mt-3 text-sm text-red-400">
              {getApiErrorMessage(createItem.error ?? updateItem.error)}
            </p>
          )}

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowItemForm(false)}
              className="rounded-lg px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createItem.isPending || updateItem.isPending}
              className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-400 disabled:opacity-50"
            >
              Save item
            </button>
          </div>
        </form>
      )}

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`rounded-lg px-3 py-2 text-sm ${
              selectedCategory === 'all'
                ? 'bg-orange-500 text-white'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            All categories
          </button>
          {categories.map((category) => (
            <button
              key={category.id}
              type="button"
              onClick={() => setSelectedCategory(category.id)}
              className={`rounded-lg px-3 py-2 text-sm ${
                selectedCategory === category.id
                  ? 'bg-orange-500 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {category.name}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:max-w-xs">
          <Search
            size={17}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
          />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search menu items..."
            className={`${inputClass} pl-9`}
          />
        </div>
      </div>

      {canManage && categories.length > 0 && (
        <div className="mb-5 rounded-xl border border-slate-800 bg-slate-900 p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-200">
            Category controls
          </h2>
          <div className="flex flex-wrap gap-2">
            {categories.map((category) => (
              <div
                key={category.id}
                className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2"
              >
                <span className="text-sm text-slate-200">
                  {category.name}
                </span>
                <StatusBadge
                  status={category.is_active ? 'ACTIVE' : 'INACTIVE'}
                />
                <button
                  type="button"
                  onClick={() => openEditCategory(category)}
                  title="Edit category"
                  className="rounded p-1 text-slate-400 hover:text-white"
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => void toggleCategory(category)}
                  title={category.is_active ? 'Deactivate' : 'Activate'}
                  className="rounded p-1 text-slate-400 hover:text-white"
                >
                  <Power size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => void removeCategory(category)}
                  title="Delete empty category"
                  className="rounded p-1 text-red-400 hover:text-red-300"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
          {(deleteCategory.isError || updateCategory.isError) && (
            <p className="mt-3 text-sm text-red-400">
              {getApiErrorMessage(
                deleteCategory.error ?? updateCategory.error,
              )}
            </p>
          )}
        </div>
      )}

      {itemsQuery.isLoading ? (
        <LoadingState message="Loading menu items..." />
      ) : itemsQuery.isError ? (
        <ErrorState
          message={getApiErrorMessage(itemsQuery.error)}
          onRetry={() => void itemsQuery.refetch()}
        />
      ) : filteredItems.length === 0 ? (
        <EmptyState
          title="No menu items found"
          description={
            search
              ? 'Try another search term or category.'
              : 'Create a menu item to start building your menu.'
          }
          action={
            canManage && categories.some((category) => category.is_active) ? (
              <button
                type="button"
                onClick={openNewItem}
                className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-400"
              >
                <Plus size={16} />
                Add menu item
              </button>
            ) : undefined
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={filteredItems}
          getRowKey={(item) => item.id}
          emptyTitle="No menu items"
        />
      )}

      <div className="mt-5 flex items-center gap-2 text-xs text-slate-500">
        <Utensils size={14} />
        Menu data is loaded from the restaurant API.
      </div>
    </section>
  )
}
