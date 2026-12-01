import { PageHeader } from '../components/PageHeader'
import { Card, EmptyState, Metric, Pill } from '../components/Workspace'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import type { RankingEntry } from '../api/types'
import { useAuth } from '../auth/AuthContext'

type Mode = 'month' | 'year'

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]

export default function RankingPage() {
  const { user } = useAuth()
  const [mode, setMode] = useState<Mode>('month')
  const [monthsAvail, setMonthsAvail] = useState<number[]>([])
  const [yearsAvail, setYearsAvail] = useState<number[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [rows, setRows] = useState<RankingEntry[] | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const [months, years] = await Promise.all([
        api.getRankingMonths().catch(() => [] as number[]),
        api.getRankingYears().catch(() => [] as number[]),
      ])
      if (cancelled) return
      const m = Array.isArray(months) ? [...months].sort((a, b) => b - a) : []
      const y = Array.isArray(years) ? [...years].sort((a, b) => b - a) : []
      setMonthsAvail(m)
      setYearsAvail(y)
      // Default to the most recent period with data.
      setSelected(m[0] ?? y[0] ?? null)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const load = useCallback(async (timestamp: number) => {
    setLoading(true)
    setRows(null)
    try {
      const data = await api.getRanking(timestamp)
      setRows(Array.isArray(data) ? data : [])
    } catch {
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (selected == null) return
    void load(selected)
  }, [selected, load])

  const options = useMemo(
    () => (mode === 'month' ? monthsAvail : yearsAvail),
    [mode, monthsAvail, yearsAvail],
  )

  // Keep the selection valid when switching between month and year mode.
  useEffect(() => {
    if (options.length === 0) return
    if (selected == null || !options.includes(selected)) {
      setSelected(options[0])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, options])

  function labelFor(value: number): string {
    if (mode === 'year') return String(value)
    const year = Math.floor(value / 100)
    const month = (value % 100) - 1
    return `${MONTH_NAMES[month] ?? '?'} ${year}`
  }

  const mineRow = rows?.find((r) => r.uid === user?.username)
  const avg =
    rows && rows.length
      ? rows.reduce((t, r) => t + (typeof r.availability === 'number' ? r.availability : 0), 0) / rows.length
      : null

  return (
    <div className="page">
      <PageHeader
        title="Sensor ranking"
        lead="Sensors ranked by how much of the period they spent sensing. Your sensors are highlighted."
        actions={
          <>
            <div className="ws-segmented" role="group" aria-label="Period">
              <button type="button" aria-pressed={mode === 'month'} onClick={() => setMode('month')}>Month</button>
              <button type="button" aria-pressed={mode === 'year'} onClick={() => setMode('year')}>Year</button>
            </div>
            <select
              className="form-control input-sm ranking-period"
              aria-label={mode === 'month' ? 'Month' : 'Year'}
              value={selected ?? ''}
              onChange={(e) => setSelected(Number(e.target.value))}
            >
              {options.map((v) => (
                <option key={v} value={v}>
                  {labelFor(v)}
                </option>
              ))}
            </select>
          </>
        }
      />

      <div className="ws-stack">
        <div className="ws-metrics">
          <Metric label="Ranked sensors" value={rows ? rows.length : '—'} icon="list-ol" />
          <Metric label="Average sensing time" value={avg != null ? `${avg.toFixed(1)}%` : '—'} icon="signal" />
          <Metric
            label="Your best rank"
            value={mineRow ? `#${mineRow.rankAvailability}` : '—'}
            icon="trophy"
            note={mineRow ? mineRow.name : 'None of your sensors are ranked'}
          />
        </div>

        <Card title={selected != null ? labelFor(selected) : 'Ranking'} description="Sensing time as a share of the period" icon="ranking-star" flush>
          {loading ? (
            <p className="muted" style={{ padding: 20, margin: 0 }}>Loading…</p>
          ) : rows !== null && rows.length === 0 ? (
            <EmptyState icon="ranking-star" title="No ranking data for this period" description="Pick another month or year." />
          ) : rows !== null ? (
            <div className="ws-table-wrap">
              <table className="table ranking-table">
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Sensor</th>
                    <th>Operator</th>
                    <th>Sensing time</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const mine = r.uid === user?.username
                    const pct = typeof r.availability === 'number' ? r.availability : null
                    return (
                      <tr key={`${r.serial}-${r.rankAvailability}`} className={mine ? 'active' : undefined}>
                        <td>
                          <span className={`ranking-rank${(r.rankAvailability ?? 99) <= 3 ? ` is-top is-${r.rankAvailability}` : ''}`}>
                            {r.rankAvailability}
                          </span>
                        </td>
                        <td>
                          <strong className="user-name">{r.name}</strong>
                          {mine && <> <Pill tone="blue">Yours</Pill></>}
                        </td>
                        <td className="ws-secondary">{r.uid}</td>
                        <td>
                          <div className="ranking-meter">
                            <span className="ranking-bar" aria-hidden="true">
                              <span style={{ width: `${Math.min(100, Math.max(0, pct ?? 0))}%` }} />
                            </span>
                            <span className="ranking-value">{pct != null ? `${pct.toFixed(2)}%` : '—'}</span>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  )
}
