import { useMemo, useState } from 'react'
import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  ClipboardList,
  Plus,
  Search,
  Power,
  X,
} from 'lucide-react'
import {
  DataTable,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from '../../components/ui'
import type { DataTableColumn } from '../../components/ui'
import { getApiErrorMessage } from '../../lib/api-error'
import { useAuth } from '../auth/useAuth'
import {
  useCreateIngredient,
  useCreateRecipe,
  useCreateStockMovement,
  useIngredients,
  useMenuItemOptions,
  useRecipes,
  useStockMovements,
  useUpdateIngredient,
  useUpdateRecipe,
} from './useInventory'
import type {
  Ingredient,
  Recipe,
  StockMovement,
} from './types'

const EMPTY_INGREDIENTS: Ingredient[] = []

type Tab = 'ingredients' | 'movements' | 'recipes'

const inputClass =
  'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-orange-400'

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

function quantity(value: string, unit: string) {
  return `${Number(value).toLocaleString('en-IN', {
    maximumFractionDigits: 3,
  })} ${unit}`
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

export default function InventoryPage() {
  const { user } = useAuth()
  const canManage = user?.permissions.includes('inventory.manage') ?? false

  const [tab, setTab] = useState<Tab>('ingredients')
  const [search, setSearch] = useState('')
  const [activeFilter, setActiveFilter] = useState('all')

  const [ingredientFormOpen, setIngredientFormOpen] = useState(false)
  const [editingIngredient, setEditingIngredient] =
    useState<Ingredient | null>(null)
  const [ingredientName, setIngredientName] = useState('')
  const [ingredientCategory, setIngredientCategory] = useState('')
  const [ingredientUnit, setIngredientUnit] =
    useState<'G' | 'ML' | 'PIECE'>('G')
  const [reorderLevel, setReorderLevel] = useState('0')

  const [movementFormOpen, setMovementFormOpen] = useState(false)
  const [movementIngredient, setMovementIngredient] = useState('')
  const [movementType, setMovementType] =
    useState<'PURCHASE_RECEIPT' | 'WASTAGE' | 'ADJUSTMENT'>(
      'PURCHASE_RECEIPT',
    )
  const [movementQuantity, setMovementQuantity] = useState('')
  const [movementNotes, setMovementNotes] = useState('')

  const [recipeFormOpen, setRecipeFormOpen] = useState(false)
  const [recipeMenuItem, setRecipeMenuItem] = useState('')
  const [recipeInstructions, setRecipeInstructions] = useState('')
  const [recipeLines, setRecipeLines] = useState([
    { ingredient_id: '', quantity: '' },
  ])

  const ingredientsQuery = useIngredients({
    q: search.trim() || undefined,
    is_active:
      activeFilter === 'all'
        ? undefined
        : activeFilter === 'active',
  })
  const movementsQuery = useStockMovements()
  const recipesQuery = useRecipes()
  const menuItemsQuery = useMenuItemOptions()

  const createIngredient = useCreateIngredient()
  const updateIngredient = useUpdateIngredient()
  const createMovement = useCreateStockMovement()
  const createRecipe = useCreateRecipe()
  const updateRecipe = useUpdateRecipe()

  const ingredients = ingredientsQuery.data ?? EMPTY_INGREDIENTS
  const movements = movementsQuery.data ?? []
  const recipes = recipesQuery.data ?? []
  const menuItems = menuItemsQuery.data ?? []

  const activeIngredients = useMemo(
    () => ingredients.filter((item) => item.is_active),
    [ingredients],
  )

  const lowStockCount = ingredients.filter(
    (item) =>
      item.is_active &&
      Number(item.available_quantity) <= Number(item.reorder_level),
  ).length

  function resetIngredientForm() {
    setIngredientFormOpen(false)
    setEditingIngredient(null)
    setIngredientName('')
    setIngredientCategory('')
    setIngredientUnit('G')
    setReorderLevel('0')
  }

  function openIngredientEdit(item: Ingredient) {
    setEditingIngredient(item)
    setIngredientName(item.name)
    setIngredientCategory(item.category ?? '')
    setIngredientUnit(item.base_unit)
    setReorderLevel(item.reorder_level)
    setIngredientFormOpen(true)
  }

  async function submitIngredient(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      if (editingIngredient) {
        await updateIngredient.mutateAsync({
          id: editingIngredient.id,
          payload: {
            name: ingredientName.trim(),
            category: ingredientCategory.trim() || null,
            reorder_level: reorderLevel,
          },
        })
      } else {
        await createIngredient.mutateAsync({
          name: ingredientName.trim(),
          category: ingredientCategory.trim() || null,
          base_unit: ingredientUnit,
          reorder_level: reorderLevel,
        })
      }
      resetIngredientForm()
    } catch {
      // The mutation error is rendered in the form.
    }
  }

  async function toggleIngredient(item: Ingredient) {
    try {
      await updateIngredient.mutateAsync({
        id: item.id,
        payload: { is_active: !item.is_active },
      })
    } catch {
      // The server response remains authoritative.
    }
  }

  async function submitMovement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const entered = Number(movementQuantity)
    if (!Number.isFinite(entered) || entered <= 0) return

    const signedQuantity =
      movementType === 'WASTAGE' ? -entered : entered

    try {
      await createMovement.mutateAsync({
        ingredient_id: movementIngredient,
        movement_type: movementType,
        quantity: String(signedQuantity),
        reference_type: null,
        reference_id: null,
        notes: movementNotes.trim() || null,
      })
      setMovementFormOpen(false)
      setMovementQuantity('')
      setMovementNotes('')
    } catch {
      // The mutation error is rendered in the form.
    }
  }

  function updateRecipeLine(
    index: number,
    field: 'ingredient_id' | 'quantity',
    value: string,
  ) {
    setRecipeLines((current) =>
      current.map((line, lineIndex) =>
        lineIndex === index ? { ...line, [field]: value } : line,
      ),
    )
  }

  async function submitRecipe(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const validLines = recipeLines.filter(
      (line) => line.ingredient_id && Number(line.quantity) > 0,
    )
    if (validLines.length === 0) return

    try {
      await createRecipe.mutateAsync({
        menu_item_id: recipeMenuItem,
        instructions: recipeInstructions.trim() || null,
        ingredients: validLines.map((line) => ({
          ingredient_id: line.ingredient_id,
          quantity: line.quantity,
        })),
      })
      setRecipeFormOpen(false)
      setRecipeMenuItem('')
      setRecipeInstructions('')
      setRecipeLines([{ ingredient_id: '', quantity: '' }])
    } catch {
      // The mutation error is rendered in the form.
    }
  }

  async function toggleRecipe(recipe: Recipe) {
    try {
      await updateRecipe.mutateAsync({
        id: recipe.id,
        payload: { is_active: !recipe.is_active },
      })
    } catch {
      // The server response remains authoritative.
    }
  }

  const ingredientColumns: DataTableColumn<Ingredient>[] = [
    {
      key: 'name',
      header: 'Ingredient',
      render: (item) => (
        <div>
          <p className="font-medium text-white">{item.name}</p>
          <p className="mt-1 text-xs text-slate-500">
            {item.category || 'Uncategorised'}
          </p>
        </div>
      ),
    },
    {
      key: 'unit',
      header: 'Unit',
      render: (item) => item.base_unit,
    },
    {
      key: 'on-hand',
      header: 'On hand',
      render: (item) => quantity(item.on_hand_quantity, item.base_unit),
    },
    {
      key: 'reserved',
      header: 'Reserved',
      render: (item) => quantity(item.reserved_quantity, item.base_unit),
    },
    {
      key: 'available',
      header: 'Available',
      render: (item) => (
        <span
          className={
            Number(item.available_quantity) <= Number(item.reorder_level)
              ? 'font-semibold text-amber-400'
              : 'font-medium text-emerald-400'
          }
        >
          {quantity(item.available_quantity, item.base_unit)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (item) => (
        <StatusBadge status={item.is_active ? 'ACTIVE' : 'INACTIVE'} />
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (item) =>
        canManage ? (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => openIngredientEdit(item)}
              className="rounded-lg px-2 py-1 text-xs text-slate-300 hover:bg-slate-700"
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => void toggleIngredient(item)}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-700"
              title={item.is_active ? 'Deactivate' : 'Activate'}
            >
              <Power size={15} />
            </button>
          </div>
        ) : null,
    },
  ]

  const movementColumns: DataTableColumn<StockMovement>[] = [
    {
      key: 'date',
      header: 'Date',
      render: (item) => (
        <span className="whitespace-nowrap">{formatDate(item.created_at)}</span>
      ),
    },
    {
      key: 'ingredient',
      header: 'Ingredient',
      render: (item) => (
        <div>
          <p className="font-medium text-white">{item.ingredient_name}</p>
          <p className="text-xs text-slate-500">{item.base_unit}</p>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Movement',
      render: (item) => <StatusBadge status={item.movement_type} />,
    },
    {
      key: 'quantity',
      header: 'Quantity',
      render: (item) => (
        <span
          className={
            Number(item.quantity) < 0
              ? 'font-semibold text-red-400'
              : 'font-semibold text-emerald-400'
          }
        >
          {Number(item.quantity) > 0 ? '+' : ''}
          {quantity(item.quantity, item.base_unit)}
        </span>
      ),
    },
    {
      key: 'notes',
      header: 'Notes',
      render: (item) => item.notes || '—',
    },
  ]

  const recipeColumns: DataTableColumn<Recipe>[] = [
    {
      key: 'name',
      header: 'Menu item',
      render: (item) => (
        <span className="font-medium text-white">{item.menu_item_name}</span>
      ),
    },
    {
      key: 'ingredients',
      header: 'Ingredients',
      render: (item) => (
        <div className="max-w-sm">
          <p>{item.ingredients.length} ingredient(s)</p>
          <p className="mt-1 truncate text-xs text-slate-500">
            {item.ingredients.map((line) => line.ingredient_name).join(', ')}
          </p>
        </div>
      ),
    },
    {
      key: 'instructions',
      header: 'Instructions',
      render: (item) => (
        <span className="block max-w-xs truncate">
          {item.instructions || '—'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (item) => (
        <StatusBadge status={item.is_active ? 'ACTIVE' : 'INACTIVE'} />
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (item) =>
        canManage ? (
          <button
            type="button"
            onClick={() => void toggleRecipe(item)}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-700"
            title={item.is_active ? 'Deactivate recipe' : 'Activate recipe'}
          >
            <Power size={15} />
          </button>
        ) : null,
    },
  ]

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'ingredients', label: 'Ingredients & stock', icon: <Archive size={16} /> },
    { id: 'movements', label: 'Stock movements', icon: <ClipboardList size={16} /> },
    { id: 'recipes', label: 'Recipes', icon: <BookOpen size={16} /> },
  ]

  return (
    <section>
      <PageHeader
        title="Inventory management"
        description="Monitor ingredient balances, stock movements and recipe requirements."
        actions={
          canManage ? (
            <>
              {tab === 'ingredients' && (
                <button
                  type="button"
                  onClick={() => setIngredientFormOpen(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-3 py-2.5 text-sm font-semibold text-white hover:bg-orange-400"
                >
                  <Plus size={16} /> Add ingredient
                </button>
              )}
              {tab === 'movements' && (
                <button
                  type="button"
                  onClick={() => setMovementFormOpen(true)}
                  disabled={activeIngredients.length === 0}
                  className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-3 py-2.5 text-sm font-semibold text-white hover:bg-orange-400 disabled:opacity-50"
                >
                  <Plus size={16} /> Record movement
                </button>
              )}
              {tab === 'recipes' && (
                <button
                  type="button"
                  onClick={() => setRecipeFormOpen(true)}
                  disabled={
                    activeIngredients.length === 0 || menuItems.length === 0
                  }
                  className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-3 py-2.5 text-sm font-semibold text-white hover:bg-orange-400 disabled:opacity-50"
                >
                  <Plus size={16} /> Create recipe
                </button>
              )}
            </>
          ) : undefined
        }
      />

      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <p className="text-sm text-slate-400">Ingredients</p>
          <p className="mt-2 text-2xl font-semibold text-white">
            {ingredients.length}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <p className="text-sm text-slate-400">Low / reorder stock</p>
          <p className="mt-2 text-2xl font-semibold text-amber-400">
            {lowStockCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <p className="text-sm text-slate-400">Recipes</p>
          <p className="mt-2 text-2xl font-semibold text-white">
            {recipes.length}
          </p>
        </div>
      </div>

      <div className="mb-5 flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${
              tab === item.id
                ? 'bg-orange-500 text-white'
                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {ingredientFormOpen && tab === 'ingredients' && (
        <form
          onSubmit={(event) => void submitIngredient(event)}
          className="mb-5 rounded-xl border border-slate-700 bg-slate-900 p-5"
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold text-white">
              {editingIngredient ? 'Edit ingredient' : 'New ingredient'}
            </h2>
            <button type="button" onClick={resetIngredientForm}>
              <X size={18} className="text-slate-400" />
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Field label="Name">
              <input
                required minLength={2} maxLength={150}
                value={ingredientName}
                onChange={(event) => setIngredientName(event.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="Category">
              <input
                maxLength={60}
                value={ingredientCategory}
                onChange={(event) => setIngredientCategory(event.target.value)}
                className={inputClass}
                placeholder="e.g. Dairy"
              />
            </Field>
            <Field label="Base unit">
              <select
                value={ingredientUnit}
                disabled={Boolean(editingIngredient)}
                onChange={(event) =>
                  setIngredientUnit(event.target.value as 'G' | 'ML' | 'PIECE')
                }
                className={inputClass}
              >
                <option value="G">Grams (G)</option>
                <option value="ML">Millilitres (ML)</option>
                <option value="PIECE">Pieces</option>
              </select>
            </Field>
            <Field label="Reorder level">
              <input
                required type="number" min="0" step="0.001"
                value={reorderLevel}
                onChange={(event) => setReorderLevel(event.target.value)}
                className={inputClass}
              />
            </Field>
          </div>
          {editingIngredient && (
            <p className="mt-3 text-xs text-slate-500">
              Base unit is locked during editing. The backend prevents unit
              changes after recipe or stock activity.
            </p>
          )}
          {(createIngredient.isError || updateIngredient.isError) && (
            <p className="mt-3 text-sm text-red-400">
              {getApiErrorMessage(
                createIngredient.error ?? updateIngredient.error,
              )}
            </p>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={resetIngredientForm}
              className="rounded-lg px-4 py-2 text-sm text-slate-300 hover:bg-slate-800">
              Cancel
            </button>
            <button type="submit"
              disabled={createIngredient.isPending || updateIngredient.isPending}
              className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              Save ingredient
            </button>
          </div>
        </form>
      )}

      {movementFormOpen && tab === 'movements' && (
        <form
          onSubmit={(event) => void submitMovement(event)}
          className="mb-5 rounded-xl border border-slate-700 bg-slate-900 p-5"
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold text-white">Record stock movement</h2>
            <button type="button" onClick={() => setMovementFormOpen(false)}>
              <X size={18} className="text-slate-400" />
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            <Field label="Ingredient">
              <select required value={movementIngredient}
                onChange={(event) => setMovementIngredient(event.target.value)}
                className={inputClass}>
                <option value="">Select ingredient</option>
                {activeIngredients.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.base_unit})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Movement type">
              <select value={movementType}
                onChange={(event) =>
                  setMovementType(event.target.value as typeof movementType)
                }
                className={inputClass}>
                <option value="PURCHASE_RECEIPT">Purchase receipt (+)</option>
                <option value="WASTAGE">Wastage (−)</option>
                <option value="ADJUSTMENT">Adjustment (+ / −)</option>
              </select>
            </Field>
            <Field label="Quantity (enter positive amount)">
              <input required type="number" min="0.001" step="0.001"
                value={movementQuantity}
                onChange={(event) => setMovementQuantity(event.target.value)}
                className={inputClass} />
            </Field>
            <div className="md:col-span-2 lg:col-span-3">
              <Field label="Notes">
                <textarea rows={2} maxLength={2000}
                  value={movementNotes}
                  onChange={(event) => setMovementNotes(event.target.value)}
                  className={inputClass}
                  placeholder="Optional reason or details" />
              </Field>
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            Wastage is submitted as a negative quantity. Purchase receipts
            and adjustments are submitted as positive quantities. For a
            negative adjustment, use the backend-supported adjustment
            workflow; this form currently records positive adjustments only.
          </p>
          {createMovement.isError && (
            <p className="mt-3 text-sm text-red-400">
              {getApiErrorMessage(createMovement.error)}
            </p>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => setMovementFormOpen(false)}
              className="rounded-lg px-4 py-2 text-sm text-slate-300 hover:bg-slate-800">
              Cancel
            </button>
            <button type="submit" disabled={createMovement.isPending}
              className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              Save movement
            </button>
          </div>
        </form>
      )}

      {recipeFormOpen && tab === 'recipes' && (
        <form
          onSubmit={(event) => void submitRecipe(event)}
          className="mb-5 rounded-xl border border-slate-700 bg-slate-900 p-5"
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold text-white">Create recipe</h2>
            <button type="button" onClick={() => setRecipeFormOpen(false)}>
              <X size={18} className="text-slate-400" />
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Menu item">
              <select required value={recipeMenuItem}
                onChange={(event) => setRecipeMenuItem(event.target.value)}
                className={inputClass}>
                <option value="">Select menu item</option>
                {menuItems.filter((item) => item.is_active).map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Preparation instructions">
              <textarea rows={2} value={recipeInstructions}
                onChange={(event) => setRecipeInstructions(event.target.value)}
                className={inputClass} />
            </Field>
          </div>
          <div className="mt-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-200">
                Recipe ingredients
              </h3>
              <button type="button"
                onClick={() => setRecipeLines((current) => [
                  ...current,
                  { ingredient_id: '', quantity: '' },
                ])}
                className="text-sm text-orange-400 hover:text-orange-300">
                + Add line
              </button>
            </div>
            <div className="space-y-3">
              {recipeLines.map((line, index) => (
                <div key={index} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_180px_auto]">
                  <select required value={line.ingredient_id}
                    onChange={(event) =>
                      updateRecipeLine(index, 'ingredient_id', event.target.value)
                    }
                    className={inputClass}>
                    <option value="">Select ingredient</option>
                    {activeIngredients.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({item.base_unit})
                      </option>
                    ))}
                  </select>
                  <input required type="number" min="0.001" step="0.001"
                    placeholder="Quantity"
                    value={line.quantity}
                    onChange={(event) =>
                      updateRecipeLine(index, 'quantity', event.target.value)
                    }
                    className={inputClass} />
                  <button type="button"
                    disabled={recipeLines.length === 1}
                    onClick={() => setRecipeLines((current) =>
                      current.filter((_, lineIndex) => lineIndex !== index)
                    )}
                    className="rounded-lg px-3 text-sm text-red-400 hover:bg-slate-800 disabled:opacity-30">
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </div>
          {createRecipe.isError && (
            <p className="mt-3 text-sm text-red-400">
              {getApiErrorMessage(createRecipe.error)}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setRecipeFormOpen(false)}
              className="rounded-lg px-4 py-2 text-sm text-slate-300 hover:bg-slate-800">
              Cancel
            </button>
            <button type="submit" disabled={createRecipe.isPending}
              className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              Create recipe
            </button>
          </div>
        </form>
      )}

      {tab === 'ingredients' && (
        <>
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <Search size={17}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input value={search} onChange={(event) => setSearch(event.target.value)}
                placeholder="Search ingredients..."
                className={`${inputClass} pl-9`} />
            </div>
            <select value={activeFilter}
              onChange={(event) => setActiveFilter(event.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white">
              <option value="all">All ingredients</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
          {ingredientsQuery.isLoading ? (
            <LoadingState message="Loading ingredients..." />
          ) : ingredientsQuery.isError ? (
            <ErrorState message={getApiErrorMessage(ingredientsQuery.error)}
              onRetry={() => void ingredientsQuery.refetch()} />
          ) : (
            <DataTable columns={ingredientColumns} data={ingredients}
              getRowKey={(item) => item.id}
              emptyTitle="No ingredients found"
              emptyDescription="Create an ingredient to begin tracking stock." />
          )}
        </>
      )}

      {tab === 'movements' && (
        <>
          {movementsQuery.isLoading ? (
            <LoadingState message="Loading stock movements..." />
          ) : movementsQuery.isError ? (
            <ErrorState message={getApiErrorMessage(movementsQuery.error)}
              onRetry={() => void movementsQuery.refetch()} />
          ) : (
            <DataTable columns={movementColumns} data={movements}
              getRowKey={(item) => item.id}
              emptyTitle="No stock movements"
              emptyDescription="Purchase receipts, wastage and adjustments will appear here." />
          )}
        </>
      )}

      {tab === 'recipes' && (
        <>
          {recipesQuery.isLoading ? (
            <LoadingState message="Loading recipes..." />
          ) : recipesQuery.isError ? (
            <ErrorState message={getApiErrorMessage(recipesQuery.error)}
              onRetry={() => void recipesQuery.refetch()} />
          ) : (
            <DataTable columns={recipeColumns} data={recipes}
              getRowKey={(item) => item.id}
              emptyTitle="No recipes created"
              emptyDescription="Create a recipe to connect menu items with their ingredient requirements." />
          )}
        </>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-4 text-xs text-slate-500">
        <span className="inline-flex items-center gap-1">
          <ArrowDownToLine size={14} /> Purchase receipts increase stock
        </span>
        <span className="inline-flex items-center gap-1">
          <ArrowUpFromLine size={14} /> Wastage decreases stock
        </span>
      </div>
    </section>
  )
}
