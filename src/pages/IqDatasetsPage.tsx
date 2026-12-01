import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/Workspace'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import type { Sensor } from '../api/types'
import { AccordionPanel } from '../components/AccordionPanel'

type Dataset = {
  id?: string | number
  modified?: string | number
  firstMeasurement?: string | number | null
  lastMeasurement?: string | number | null
  centerFrequency?: number
  antennaGain?: number
  samplingRate?: number
  size?: number
}

const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB', 'PB']

/** Exact port of `filesize` filter in iq-datasets.js. */
function filesize(bytes: number | undefined): string {
  if (bytes == null || Number.isNaN(bytes) || !Number.isFinite(bytes)) return '?'
  let unit = 0
  let b = bytes
  while (b >= 1024) {
    b /= 1024
    unit++
  }
  return `${b.toFixed(0)} ${UNITS[unit]}`
}

function formatDate(value: string | number | null | undefined, withMs: boolean): string {
  if (value == null) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number, len = 2) => String(n).padStart(len, '0')
  const base = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  return withMs ? `${base}.${pad(d.getMilliseconds(), 3)}` : base
}

/** Exact port of iq-datasets.html / iq-datasets.js (IqDatasetsController). */
export default function IqDatasetsPage() {
  const [datasets, setDatasets] = useState<Record<string, Dataset[]>>({})
  const [senInfo, setSenInfo] = useState<Record<string, Sensor>>({})
  const [accordion, setAccordion] = useState<Record<string, boolean>>({})
  const [collapsed, setCollapsed] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [rawDatasets, sensors] = await Promise.all([
          api.getIqDatasets(),
          api.getSensors(),
        ])
        if (cancelled) return

        const info: Record<string, Sensor> = {}
        for (const s of sensors ?? []) {
          if (s.serial != null) info[String(s.serial)] = s
        }
        setSenInfo(info)

        const raw = (rawDatasets ?? {}) as Record<string, Dataset[]>
        const nextAccordion: Record<string, boolean> = {}
        const grouped: Record<string, Dataset[]> = {}
        for (const [serial, sets] of Object.entries(raw)) {
          const list = Array.isArray(sets) ? sets : []
          if (list.length > 0) nextAccordion[serial] = false
          grouped[serial] = list
        }
        setDatasets(grouped)
        setAccordion(nextAccordion)
      } catch (err) {
        console.error(err)
        if (!cancelled) setError('Could not retrieve data')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const serials = useMemo(
    () => Object.keys(datasets).filter((k) => (datasets[k]?.length ?? 0) > 0),
    [datasets],
  )
  const hasData = serials.length > 0

  function toggleAccordion() {
    setAccordion((prev) => {
      const next: Record<string, boolean> = {}
      for (const k of Object.keys(prev)) next[k] = collapsed
      return next
    })
    setCollapsed((c) => !c)
  }

  function setOpen(serial: string, open: boolean) {
    setAccordion((prev) => {
      const next = { ...prev, [serial]: open }
      const allOpen = Object.values(next).every(Boolean)
      const allClosed = Object.values(next).every((v) => !v)
      if (allOpen) setCollapsed(false)
      if (allClosed) setCollapsed(true)
      return next
    })
  }

  const totalSets = serials.reduce((t, serial) => t + (datasets[serial]?.length ?? 0), 0)

  return (
    <div className="page-wide">
      <PageHeader
        title="I/Q datasets"
        lead="Raw I/Q recordings from your sensors, for reproducible experiments and offline analysis."
      />

      <div className="ws-stack">
        <div className="ws-grid iq-formats">
          <div className="ws-metric">
            <div>
              <span className="ws-metric-label">Avro</span>
              <p className="iq-format-text">
                Meta-information plus measurement data in Avro, a widely used binary serialization format from the
                Hadoop ecosystem.
              </p>
            </div>
            <span className="tool-icon"><i className="fa-solid fa-file-zipper" aria-hidden="true" /></span>
          </div>
          <div className="ws-metric">
            <div>
              <span className="ws-metric-label">Raw</span>
              <p className="iq-format-text">
                I/Q samples only, as a sequence of 32-bit little-endian floats. A good fit if your pipeline cannot
                read Avro.
              </p>
            </div>
            <span className="tool-icon"><i className="fa-solid fa-file-waveform" aria-hidden="true" /></span>
          </div>
        </div>

        {error ? <div className="alert alert-danger">{error}</div> : null}

        <div className="ws-toolbar">
          <span className="ws-count">
            {loading ? 'Loading…' : `${totalSets} recording${totalSets === 1 ? '' : 's'} from ${serials.length} sensor${serials.length === 1 ? '' : 's'}`}
          </span>
          <span className="ws-spacer" />
          {hasData ? (
            <button className="btn btn-default btn-sm" type="button" onClick={toggleAccordion}>
              <i className={`fa-solid fa-${collapsed ? 'up-right-and-down-left-from-center' : 'down-left-and-up-right-to-center'}`} aria-hidden="true" />{' '}
              {collapsed ? 'Expand' : 'Collapse'} all
            </button>
          ) : null}
        </div>

        {!hasData && !loading ? (
          <section className="ws-card">
            <EmptyState icon="database" title="No recordings yet" description="I/Q recordings made by your sensors will appear here." />
          </section>
        ) : null}

        <div>
          {serials.map((serial) => {
            const measurements = datasets[serial] ?? []
            const info = senInfo[serial]
            return (
              <AccordionPanel
                key={serial}
                heading={
                  <>
                    <span className="iq-sensor">{info?.name ?? serial}</span>
                    <span className="ws-mono">{String(info?.serial ?? serial)}</span>
                    <span className="badge">{measurements.length} recording{measurements.length === 1 ? '' : 's'}</span>
                  </>
                }
                open={accordion[serial] ?? false}
                onToggle={(open) => setOpen(serial, open)}
              >
                {info ? (
                  <dl className="iq-meta">
                    <div><dt>Operator</dt><dd>{info.uid ?? '—'}</dd></div>
                    <div><dt>Address</dt><dd>{info.address ?? '—'}</dd></div>
                    <div><dt>Country</dt><dd>{info.country ?? '—'}</dd></div>
                  </dl>
                ) : null}

                <div className="ws-table-wrap">
                  <table className="table table-condensed">
                    <thead>
                      <tr>
                        <th>First measurement</th>
                        <th>Last measurement</th>
                        <th>Center frequency</th>
                        <th>Antenna gain</th>
                        <th>Sampling rate</th>
                        <th>Size</th>
                        <th className="text-right">Download</th>
                      </tr>
                    </thead>
                    <tbody>
                      {measurements.map((m, i) => {
                        const unknown = <span className="ws-secondary">Unknown</span>
                        return (
                          <tr key={String(m.id ?? i)}>
                            <td>{m.firstMeasurement ? formatDate(m.firstMeasurement, true) : unknown}</td>
                            <td>{m.lastMeasurement ? formatDate(m.lastMeasurement, true) : formatDate(m.modified, false)}</td>
                            <td>{m.centerFrequency ? `${m.centerFrequency / 1_000_000} MHz` : unknown}</td>
                            <td>{m.antennaGain ? `${m.antennaGain} dB` : unknown}</td>
                            <td>
                              {m.samplingRate
                                ? m.samplingRate >= 1_000_000
                                  ? `${(m.samplingRate / 1_000_000).toFixed(3)} MS/s`
                                  : `${m.samplingRate}/s`
                                : unknown}
                            </td>
                            <td className="ws-mono">{filesize(m.size)}</td>
                            <td className="text-right">
                              <span className="ws-row-actions">
                                <a
                                  className="btn btn-default btn-xs"
                                  title="Download as Raw File. Please be patient. The download might need a few seconds to start."
                                  href={`/api/iq/download/raw?serial=${serial}&dataset=${m.id}`}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  <i className="fa-solid fa-download" aria-hidden="true" /> Raw
                                </a>
                                <a
                                  className="btn btn-primary btn-xs"
                                  title="Download as Avro"
                                  href={`/api/iq/download/avro?serial=${serial}&dataset=${m.id}`}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  <i className="fa-solid fa-download" aria-hidden="true" /> Avro
                                </a>
                              </span>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </AccordionPanel>
            )
          })}
        </div>
      </div>
    </div>
  )
}
