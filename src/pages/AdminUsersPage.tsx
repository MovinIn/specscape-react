import { useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import type { AdminUser } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { PageHeader } from '../components/PageHeader'
import { Card, EmptyState, Metric, Pill } from '../components/Workspace'

// View of GET /user/list, with per-row delete via DELETE /user/{uid}. No role
// column: the `admin` field this endpoint returns is not populated (false even
// for known admins).

type SortKey = 'fullName' | 'uid' | 'mail' | 'organization' | 'enabled'

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'fullName', label: 'Name' },
  { key: 'uid', label: 'Username' },
  { key: 'mail', label: 'Email' },
  { key: 'organization', label: 'Organization' },
  { key: 'enabled', label: 'Status' },
]

function compare(a: AdminUser, b: AdminUser, key: SortKey): number {
  // Active sorts before Inactive when ascending
  if (key === 'enabled') return Number(b.enabled) - Number(a.enabled)
  return (a[key] ?? '').localeCompare(b[key] ?? '', undefined, { sensitivity: 'base' })
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [inactiveOnly, setInactiveOnly] = useState(false)
  const [sortKey, setSortKey] = useState<SortKey>('uid')
  const [sortAsc, setSortAsc] = useState(true)
  const [deleting, setDeleting] = useState<string | null>(null)
  const { user: me } = useAuth()

  async function deleteUser(u: AdminUser) {
    if (!window.confirm(`Delete user "${u.uid}"? This cannot be undone.`)) return
    setDeleting(u.uid)
    setError(null)
    try {
      await api.deleteUser(u.uid)
      setUsers((prev) => prev.filter((x) => x.uid !== u.uid))
    } catch (e) {
      const status = (e as { status?: number }).status
      setError(
        status === 403
          ? `You are not allowed to delete "${u.uid}".`
          : status === 404
            ? `User "${u.uid}" was not found.`
            : `Could not delete "${u.uid}".`,
      )
    } finally {
      setDeleting(null)
    }
  }

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const list = await api.listUsers()
        if (!cancelled) setUsers(Array.isArray(list) ? list : [])
      } catch {
        if (!cancelled) setError('Could not load the user list.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows = users.filter((u) => {
      if (inactiveOnly && u.enabled) return false
      if (!q) return true
      return [u.fullName, u.uid, u.mail].some((v) => (v ?? '').toLowerCase().includes(q))
    })
    rows.sort((a, b) => (sortAsc ? 1 : -1) * compare(a, b, sortKey))
    return rows
  }, [users, search, inactiveOnly, sortKey, sortAsc])

  function sortBy(key: SortKey) {
    if (key === sortKey) {
      setSortAsc((asc) => !asc)
    } else {
      setSortKey(key)
      setSortAsc(true)
    }
  }

  const inactiveCount = users.filter((u) => !u.enabled).length

  return (
    <div className="page-wide">
      <PageHeader
        title="Users"
        lead="Everyone with a SpecScape account. Inactive accounts have not confirmed their email address."
      />

      {error ? <div className="alert alert-danger">{error}</div> : null}

      <div className="ws-stack">
        <div className="ws-metrics">
          <Metric label="Accounts" value={loading ? '—' : users.length} icon="users" />
          <Metric label="Active" value={loading ? '—' : users.length - inactiveCount} icon="user-check" />
          <Metric label="Inactive" value={loading ? '—' : inactiveCount} icon="user-clock" />
        </div>

        <Card
          title="All accounts"
          description={loading ? 'Loading…' : `${shown.length} of ${users.length} shown`}
          icon="address-book"
          flush
          actions={
            <div className="ws-toolbar">
              <label className="ws-check">
                <input
                  type="checkbox"
                  checked={inactiveOnly}
                  onChange={(e) => setInactiveOnly(e.target.checked)}
                />
                Inactive only
              </label>
              <label className="ws-search">
                <span className="sr-only">Search users</span>
                <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
                <input
                  type="search"
                  className="form-control input-sm"
                  placeholder="Search name, username or email"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
            </div>
          }
        >
          {!loading && shown.length === 0 ? (
            <EmptyState icon="user-slash" title="No users match" description="Try a different search or clear the inactive filter." />
          ) : (
            <div className="ws-table-wrap">
              <table className="table table-hover">
                <thead>
                  <tr>
                    {COLUMNS.map((c) => (
                      <th
                        key={c.key}
                        aria-sort={sortKey === c.key ? (sortAsc ? 'ascending' : 'descending') : 'none'}
                      >
                        <button type="button" className={`ws-sort${sortKey === c.key ? ' is-sorted' : ''}`} onClick={() => sortBy(c.key)}>
                          {c.label}
                          <i
                            className={`fa-solid fa-${sortKey === c.key ? (sortAsc ? 'arrow-up' : 'arrow-down') : 'sort'}`}
                            aria-hidden="true"
                          />
                        </button>
                      </th>
                    ))}
                    <th><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((u) => (
                    <tr key={u.uid}>
                      <td><strong className="user-name">{u.fullName}</strong></td>
                      <td className="ws-mono">{u.uid}</td>
                      <td className="ws-secondary">{u.mail}</td>
                      <td>{u.organization ?? <span className="ws-secondary">—</span>}</td>
                      <td>
                        {u.enabled ? <Pill tone="green">Active</Pill> : <Pill tone="grey">Inactive</Pill>}
                      </td>
                      <td className="text-right">
                        <button
                          type="button"
                          className="btn btn-danger-soft btn-xs"
                          disabled={deleting !== null || u.uid === me?.username}
                          title={u.uid === me?.username ? 'You cannot delete your own account' : `Delete ${u.uid}`}
                          onClick={() => deleteUser(u)}
                        >
                          <i className="fa-solid fa-trash-can" aria-hidden="true" />{' '}
                          {deleting === u.uid ? 'Deleting…' : 'Delete'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
