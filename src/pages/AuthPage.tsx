import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'

export default function AuthPage() {
  const { authenticated, login, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/sensors'

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(false)

  async function handleLogin(e: FormEvent) {
    e.preventDefault()
    const ok = await login(username, password)
    if (ok) {
      setError(false)
      navigate(from, { replace: true })
    } else {
      setError(true)
    }
  }

  async function handleLogout() {
    await logout()
    navigate('/partners')
    setTimeout(() => {
      window.location.assign('/')
    }, 2000)
  }

  if (authenticated) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <span className="tool-icon"><i className="fa-solid fa-right-from-bracket" aria-hidden="true" /></span>
          <h1>Sign out</h1>
          <p className="auth-lead">End your session on this device.</p>
          <button className="btn btn-primary btn-block" onClick={handleLogout}>
            Sign out
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <img className="auth-mark" src="/images/specscape-globe-logo-cropped.png" alt="" width={40} height={40} />
        <h1>Sign in to SpecScape</h1>
        <p className="auth-lead">Use your SpecScape account to access the research workspace.</p>

        {error ? (
          <div className="alert alert-danger" role="alert">
            <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" /> Sign in failed. Check your username
            and password.
          </div>
        ) : null}

        <form role="form" className="form" onSubmit={handleLogin}>
          <div className="form-group">
            <label htmlFor="username">Username</label>
            <input
              type="text"
              className="form-control"
              id="username"
              name="username"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <div className="form-group">
            <div className="auth-label-row">
              <label htmlFor="password">Password</label>
              <Link to="/account/recover">Forgot password?</Link>
            </div>
            <input
              type="password"
              className="form-control"
              id="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary btn-block">
            Sign in
          </button>
        </form>

        <p className="auth-foot">
          New to SpecScape? <Link to="/account/register">Create an account</Link>
        </p>
      </div>
    </div>
  )
}
