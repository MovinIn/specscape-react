import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import type {
  SignalingSensorTime,
  SignalingStatus,
  SignalingUsageHour,
  SignalingUserTime,
} from '../api/types'
import { HcChart } from '../components/HcChart'
import { PageHeader } from '../components/PageHeader'
import { Card, EmptyState, Metric } from '../components/Workspace'

type ChartOptions = Record<string, unknown>

const pad = (n: number) => String(n).padStart(2, '0')

/** Angular `date: 'yyyy-MM-dd HH:mm:ss'` (local time). */
function dateTime(ms: number): string {
  const d = new Date(ms)
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  )
}

/** Angular `date: 'HH:mm:ss': 'UTC'` — like the legacy page, wraps after 24h. */
function hms(ms: number): string {
  const d = new Date(ms)
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
}

/** Shared y axis of the two duration bar charts. */
const DURATION_AXIS = {
  type: 'datetime',
  dateTimeLabelFormats: {
    second: '%H:%M',
    minute: '%H:%M',
    hour: '%H:%M',
    day: '%H:%M',
    week: '%H:%M',
    month: '%H:%M',
    year: '%H:%M',
  },
  title: { text: 'Duration [hours]' },
}

/** `reflow`: the legacy sensor chart sets chart.reflow, the user chart does not. */
function durationChart(
  title: string,
  categories: unknown[],
  durations: number[],
  reflow: boolean,
): ChartOptions {
  return {
    ...(reflow ? { chart: { reflow: true } } : {}),
    title: { text: title },
    xAxis: { categories },
    yAxis: DURATION_AXIS,
    tooltip: { pointFormat: '{point.y:%H:%M:%S}' },
    series: [
      {
        name: 'Usage Time',
        type: 'bar',
        showInLegend: false,
        data: durations.map((d) => [d * 1000]),
      },
    ],
  }
}

/** Port of streaming-status.html / streaming-status.js (route /spectrum-decoder-status). */
export default function StreamingStatusPage() {
  const [loading, setLoading] = useState(true)
  const [sensors, setSensors] = useState<Record<string, string | undefined>>({})
  const [status, setStatus] = useState<SignalingStatus>({})
  const [userTimes, setUserTimes] = useState<SignalingUserTime[]>([])
  const [sensorTimes, setSensorTimes] = useState<SignalingSensorTime[]>([])
  const [now, setNow] = useState(() => Date.now())
  const [activePill, setActivePill] = useState(0)
  const [charts, setCharts] = useState<{
    byUser: ChartOptions
    bySensor: ChartOptions
    byHour: ChartOptions
  } | null>(null)

  useEffect(() => {
    let cancelled = false
    let interval: number | undefined

    const sensorsReq = api.getSensors()
    sensorsReq.catch(() => {
      if (!cancelled) alert('Failed to load data')
    })

    Promise.all([
      sensorsReq,
      api.getSignalingStatus(),
      api.getSignalingSensorTimes(),
      api.getSignalingUserTimes(),
      api.getSignalingUsageTimes(),
    ]).then(
      ([sensorList, st, sTimes, uTimes, hours]) => {
        if (cancelled) return
        const names: Record<string, string | undefined> = {}
        for (const s of sensorList ?? []) names[String(s.serial)] = s.name
        const sensorTimesList = sTimes ?? []
        const userTimesList = uTimes ?? []
        const usageHours: SignalingUsageHour[] = hours ?? []

        setSensors(names)
        setStatus(st ?? {})
        setSensorTimes(sensorTimesList)
        setUserTimes(userTimesList)

        const totalUsage = usageHours.reduce((p, c) => c.startedSessions + p, 0)
        setCharts({
          byUser: durationChart(
            'Most Active Users',
            userTimesList.map((ut) => ut.uid),
            userTimesList.map((ut) => ut.duration),
            false,
          ),
          bySensor: durationChart(
            'Most Famous Sensors',
            sensorTimesList.map((ut) => names[String(ut.sensorId)]),
            sensorTimesList.map((ut) => ut.duration),
            true,
          ),
          byHour: {
            chart: { reflow: true },
            title: { text: 'Usage by Hour' },
            xAxis: {
              title: { text: 'Hour of Day (UTC)' },
              // legacy: [...Array(23).keys()], i.e. 0..22
              categories: [...Array(23).keys()],
            },
            yAxis: { title: { text: 'Started Sessions [%]' } },
            tooltip: {
              headerFormat: '<span style="font-size: 10px">{point.key}:</span> ',
              pointFormat: '{point.y}%',
              valueDecimals: 0,
            },
            series: [
              {
                type: 'column',
                showInLegend: false,
                data: usageHours.map((uh) => [uh.hour, (uh.startedSessions / totalUsage) * 100]),
              },
            ],
          },
        })
        setLoading(false)

        interval = window.setInterval(() => {
          api.getSignalingStatus().then(
            (s) => {
              if (cancelled) return
              setStatus(s ?? {})
              setNow(Date.now())
            },
            (err) => console.log(err),
          )
        }, 5000)
      },
      () => {
        if (!cancelled) alert('Error retrieving stats!')
      },
    )

    return () => {
      cancelled = true
      window.clearInterval(interval)
    }
  }, [])

  const tabs: { heading: string; count: number | undefined; body: ReactNode }[] = [
    {
      heading: 'Connected Sensors',
      count: status.connectedSensors?.length,
      body: (
        <table className="table">
          <thead>
            <tr>
              <th>Sensor</th>
              <th>Serial</th>
            </tr>
          </thead>
          <tbody>
            {(status.connectedSensors ?? []).map((c) => (
              <tr key={String(c)}>
                <td>{sensors[String(c)] ?? <span className="ws-secondary">Unknown</span>}</td>
                <td className="ws-mono">{c}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ),
    },
    {
      heading: 'Connected Clients',
      count: status.connectedClients?.length,
      body: (
        <table className="table">
          <thead>
            <tr>
              <th>Client</th>
            </tr>
          </thead>
          <tbody>
            {(status.connectedClients ?? []).map((c, i) => (
              <tr key={i}>
                <td>{c ?? <span className="ws-secondary">Anonymous</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ),
    },
    {
      heading: 'Active RTC Sessions',
      count: status.rtc?.length,
      body: (
        <table className="table">
          <thead>
            <tr>
              <th>User</th>
              <th>Sensor</th>
              <th>Start</th>
              <th>Duration</th>
            </tr>
          </thead>
          <tbody>
            {(status.rtc ?? []).map((c, i) => (
              <tr key={i}>
                <td>{c.clientUid}</td>
                <td>{sensors[String(c.sensorId)]}</td>
                <td>{dateTime(c.start * 1000)}</td>
                <td>{hms(now - c.start * 1000)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ),
    },
  ]

  const framed = (opts: ChartOptions | null | undefined) =>
    opts ? { ...opts, title: { text: null }, chart: { ...((opts.chart as object) ?? {}), height: null } } : null
  const active = tabs[activePill]

  return (
    <div className="page-wide">
      <PageHeader
        title="Signaling status"
        lead="Live connections to the signaling server, refreshed every 5 seconds, and decoder usage over time."
      />
      <div className="ws-stack">
        <div className="ws-metrics">
          <Metric label="Connected sensors" value={status.connectedSensors?.length ?? '—'} icon="tower-broadcast" />
          <Metric label="Connected clients" value={status.connectedClients?.length ?? '—'} icon="display" />
          <Metric label="Active RTC sessions" value={status.rtc?.length ?? '—'} icon="headphones" />
          <Metric label="Users with sessions" value={userTimes.length} icon="users" />
        </div>

        <section className="ws-card">
          <ul className="nav nav-tabs ws-card-tabs" role="tablist">
            {tabs.map((t, i) => (
              <li key={t.heading} className={activePill === i ? 'active' : undefined} role="presentation">
                <button type="button" role="tab" aria-selected={activePill === i} onClick={() => setActivePill(i)}>
                  {t.heading} <span className="badge">{t.count ?? 0}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="ws-card-body is-flush" role="tabpanel">
            {loading ? (
              <p className="muted" style={{ padding: 20, margin: 0 }}>Loading…</p>
            ) : active.count ? (
              <div className="ws-table-wrap">{active.body}</div>
            ) : (
              <EmptyState icon="plug" title={`No ${active.heading.toLowerCase()}`} description="This list updates automatically." />
            )}
          </div>
        </section>

        <div className="ws-grid">
          <Card title="Most active users" description="Total decoder session time per user">
            <div className="ws-chart is-short">
              <HcChart options={framed(charts?.byUser)} />
            </div>
            <table className="table table-condensed status-table">
              <thead>
                <tr>
                  <th>Username</th>
                  <th className="text-right">Duration</th>
                </tr>
              </thead>
              <tbody>
                {userTimes.map((d, i) => (
                  <tr key={i}>
                    <td>{d.uid}</td>
                    <td className="text-right ws-mono">{hms(d.duration * 1000)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card title="Most used sensors" description="Total decoder session time per sensor">
            <div className="ws-chart is-short">
              <HcChart options={framed(charts?.bySensor)} />
            </div>
            <table className="table table-condensed status-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Serial</th>
                  <th className="text-right">Duration</th>
                </tr>
              </thead>
              <tbody>
                {sensorTimes.map((d, i) => (
                  <tr key={i}>
                    <td>{sensors[String(d.sensorId)]}</td>
                    <td className="ws-mono">{d.sensorId}</td>
                    <td className="text-right ws-mono">{hms(d.duration * 1000)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <div className="ws-span-2">
            <Card title="Usage by hour" description="Share of sessions started in each hour of the day (UTC)">
              <div className="ws-chart">
                <HcChart options={framed(charts?.byHour)} />
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  )
}
