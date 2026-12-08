import { useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { ArrowRight, ChefHat } from 'lucide-react'
import axios from 'axios'
import { useAuth } from '../features/auth/useAuth'

function errorMessage(error: unknown) {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail
    return typeof detail === 'string' ? detail : 'Unable to sign in. Check your details and try again.'
  }
  return 'An unexpected error occurred.'
}

export default function LoginPage() {
  const { login, isAuthenticated } = useAuth()
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (isAuthenticated) return <Navigate to="/" replace />

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      await login({ identifier: identifier.trim(), password })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="flex min-h-screen bg-slate-950 text-white">
      <section className="hidden flex-1 flex-col justify-between bg-gradient-to-br from-orange-500 via-orange-600 to-amber-700 p-12 lg:flex">
        <div className="flex items-center gap-3 text-xl font-semibold">
          <ChefHat size={30} />
          <span>ServiceOS</span>
        </div>
        <div className="max-w-xl">
          <p className="mb-4 text-sm font-semibold uppercase tracking-[0.25em] text-orange-100">
            Restaurant Management & Smart POS
          </p>
          <h1 className="text-5xl font-semibold leading-tight">
            One workspace for every part of your restaurant.
          </h1>
          <p className="mt-6 max-w-lg text-lg leading-8 text-orange-50">
            Manage service, kitchen operations, inventory and billing from one place.
          </p>
        </div>
        <p className="text-sm text-orange-100">Restaurant operations workspace</p>
      </section>

      <section className="flex w-full items-center justify-center px-6 py-12 lg:w-[520px] lg:px-14">
        <div className="w-full max-w-sm">
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <ChefHat className="text-orange-400" size={28} />
            <span className="text-xl font-semibold">ServiceOS</span>
          </div>
          <p className="text-sm font-medium text-orange-400">WELCOME BACK</p>
          <h2 className="mt-3 text-3xl font-semibold">Sign in to your account</h2>
          <p className="mt-2 text-sm text-slate-400">
            Enter your account details to continue.
          </p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            <div>
              <label htmlFor="identifier" className="mb-2 block text-sm text-slate-300">
                Username or email
              </label>
              <input
                id="identifier"
                autoComplete="username"
                required
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 outline-none transition focus:border-orange-400"
                placeholder="Enter username or email"
              />
            </div>
            <div>
              <label htmlFor="password" className="mb-2 block text-sm text-slate-300">
                Password
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 outline-none transition focus:border-orange-400"
                placeholder="Enter password"
              />
            </div>

            {error && (
              <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-3 font-semibold text-white transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? 'Signing in...' : 'Sign in'}
              {!submitting && <ArrowRight size={18} />}
            </button>
          </form>

          <p className="mt-7 text-center text-sm text-slate-400">
            New customer?{' '}
            <Link to="/register" className="font-medium text-orange-400 hover:text-orange-300">
              Create an account
            </Link>
          </p>
        </div>
      </section>
    </main>
  )
}
