import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import PageHeader from '../components/PageHeader'
import { Card, EmptyState, Pill, type Tone } from '../components/Workspace'

type Application = Record<string, unknown>

export default function SponsoringListPage() {
  const [apps, setApps] = useState<Application[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const list = await api.getAllSensorApplications()
        if (cancelled) return
        setApps(Array.isArray(list) ? (list as Application[]) : [])
      } catch {
        if (!cancelled) setError('Could not load sensor applications.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const statusTone = (st: string): Tone =>
    /ship/i.test(st) ? 'green' : /delet|reject|declin/i.test(st) ? 'red' : /pend|new|open/i.test(st) ? 'amber' : 'grey'

  return (
    <div className="page-wide">
      <PageHeader
        title="Sponsoring requests"
        lead="Applications for sponsored sensor kits. Open one to review the applicant and update its status."
      />
      {error ? <div className="error-banner">{error}</div> : null}
      <Card title="Applications" description={loading ? 'Loading…' : `${apps.length} total`} icon="inbox" flush>
        {!loading && apps.length === 0 ? (
          <EmptyState icon="inbox" title="No applications yet" description="New sponsoring requests will appear here." />
        ) : (
          <div className="ws-table-wrap">
            <table className="table table-hover">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Applicant</th>
                  <th>Status</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {apps.map((a, i) => {
                  const id = a.id ?? a.applicationId ?? i
                  const st = String(a.status ?? a.state ?? '—')
                  return (
                    <tr key={String(id)}>
                      <td className="ws-mono">{String(id)}</td>
                      <td>{String(a.name ?? a.username ?? a.email ?? '—')}</td>
                      <td>
                        <Pill tone={statusTone(st)}>{st}</Pill>
                      </td>
                      <td className="text-right">
                        <Link className="btn btn-default btn-xs" to={`/sensor-application/${id}`}>
                          Review <i className="fa-solid fa-arrow-right" aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
