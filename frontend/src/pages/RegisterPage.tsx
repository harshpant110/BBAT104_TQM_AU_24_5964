import { useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import axios from 'axios'
import { useAuth } from '../features/auth/useAuth'

function errorMessage(error: unknown) {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail
    return typeof detail === 'string' ? detail : 'Unable to create the account. Check the submitted details.'
  }
  return 'An unexpected error occurred.'
}

export default function RegisterPage() {
  const { register, isAuthenticated } = useAuth()
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (isAuthenticated) return <Navigate to="/" replace />

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      await register({ full_name: fullName.trim(), username: username.trim(), email: email.trim(), password })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-6 py-12 text-white">
      <section className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
        <p className="text-sm font-semibold text-orange-400">CUSTOMER ACCOUNT</p>
        <h1 className="mt-3 text-3xl font-semibold">Create your account</h1>
        <p className="mt-2 text-sm text-slate-400">
          Public registration creates a Customer account.
        </p>

        <form onSubmit={handleSubmit} className="mt-7 space-y-4">
          <div>
            <label htmlFor="fullName" className="mb-2 block text-sm text-slate-300">Full name</label>
            <input id="fullName" required minLength={2} maxLength={150} value={fullName} onChange={(e) => setFullName(e.target.value)} className="form-input" autoComplete="name" />
          </div>
          <div>
            <label htmlFor="username" className="mb-2 block text-sm text-slate-300">Username</label>
            <input id="username" required minLength={3} maxLength={80} pattern="[A-Za-z0-9_.-]+" value={username} onChange={(e) => setUsername(e.target.value)} className="form-input" autoComplete="username" />
          </div>
          <div>
            <label htmlFor="email" className="mb-2 block text-sm text-slate-300">Email</label>
            <input id="email" type="email" required maxLength={255} value={email} onChange={(e) => setEmail(e.target.value)} className="form-input" autoComplete="email" />
          </div>
          <div>
            <label htmlFor="password" className="mb-2 block text-sm text-slate-300">Password</label>
            <input id="password" type="password" required minLength={12} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} className="form-input" autoComplete="new-password" />
            <p className="mt-1 text-xs text-slate-500">Use at least 12 characters.</p>
          </div>

          {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}

          <button disabled={submitting} className="w-full rounded-xl bg-orange-500 px-4 py-3 font-semibold transition hover:bg-orange-400 disabled:opacity-60">
            {submitting ? 'Creating account...' : 'Create account'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-400">
          Already registered? <Link to="/login" className="text-orange-400 hover:text-orange-300">Sign in</Link>
        </p>
      </section>
    </main>
  )
}
