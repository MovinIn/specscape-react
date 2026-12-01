import { PageHeader } from '../components/PageHeader'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import type { AggregatedSpectrum, Sensor } from '../api/types'
import { sensorCluster } from '../lib/sensorGeo'
import { useAuth } from '../auth/AuthContext'
import LeafletMap, { type MapMarker } from '../components/LeafletMap'
import { EsBarPlot } from '../components/specmon/EsBarPlot'
import { EsWaterfall } from '../components/specmon/EsWaterfall'
import type { RowData, WaterfallData } from '../components/specmon/waterfallEngine'
import {
  extractSpectrumMatrix,
  formatHz,
  printDate,
  sensorOptions,
  type SpectrumMatrix,
} from '../lib/spectrum'

/**
 * Frequency Channel Occupancy per ITU-R SM.2256-1: percentage of samples in
 * each frequency bin whose SNR exceeds a fixed threshold. Matches the
 * original occupancy.js, which used a flat 15 dB threshold on the SNR
 * values returned by the API (not a noise-floor-relative one).
 */
function occupancyPercents(matrix: SpectrumMatrix, thresholdDb: number): number[] {
  const cols = matrix[0]?.length ?? 0
  const out: number[] = []
  for (let x = 0; x < cols; x++) {
    let hits = 0
    let samples = 0
    for (const row of matrix) {
      const v = row[x]
      if (typeof v !== 'number' || !Number.isFinite(v)) continue
      samples++
      if (v > thresholdDb) hits++
    }
    out.push(samples ? (hits / samples) * 100 : 0)
  }
  return out
}

function drawOccupancy(canvas: HTMLCanvasElement, percents: number[]) {
  const ctx = canvas.getContext('2d')
  if (!ctx || !percents.length) return
  const dpr = window.devicePixelRatio || 1
  const cssW = canvas.clientWidth || 640
  const cssH = 150
  canvas.width = Math.floor(cssW * dpr)
  canvas.height = Math.floor(cssH * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cssW, cssH)

  const padL = 4
  const padR = 4
  const padT = 8
  const padB = 8
  const plotW = cssW - padL - padR
  const plotH = cssH - padT - padB

  ctx.strokeStyle = '#2e6da4'
  ctx.lineWidth = 2
  ctx.beginPath()
  percents.forEach((p, i) => {
    const x = padL + (i / Math.max(1, percents.length - 1)) * plotW
    const y = padT + plotH - (p / 100) * plotH
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.stroke()
}

const FREQ_RESOLUTIONS = [10_000, 100_000, 1_000_000, 10_000_000, 100_000_000]
const YLIM: [number, number] = [0, 60]
/** Fixed SNR threshold above which a channel counts as occupied (occupancy.js). */
const OCCUPANCY_THRESHOLD_DB = 15
// Loaded on first use: h3-js reserves 32 MB of memory as soon as it is imported,
// which time-view users shouldn't pay for.
const SpecMonMapView = lazy(() =>
  import('../components/specmon/SpecMonMapView').then((m) => ({ default: m.SpecMonMapView })),
)

/** Synthetic map data is centred here when the sensor has no position (demo-zurich). */
const DEFAULT_MAP_CENTER: [number, number] = [47.3769, 8.5417]


type SpecMonView = 'time' | 'map'

/** Live mode refresh interval. */
const LIVE_POLL_MS = 30_000

export default function SpecMonPage() {
  const { user, isAdmin } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()

  const [allSensors, setAllSensors] = useState<Sensor[]>([])
  /** Sensors used to place the spatial view; null until the catalog has loaded. */
  const [centerSensors, setCenterSensors] = useState<Sensor[] | null>(null)
  const [sensor, setSensor] = useState<{ serial: string; name: string; uid?: string }>({
    serial: searchParams.get('sensor') ?? '',
    name: '',
  })
  const [senSelDialog, setSenSelDialog] = useState(false)
  // The URL is the source of truth for the view, so sidebar links between the
  // time and map views (same route, different query) switch the page.
  const view: SpecMonView = searchParams.get('view') === 'map' ? 'map' : 'time'
  const setView = useCallback(
    (next: SpecMonView) =>
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          if (next === 'map') params.set('view', 'map')
          else params.delete('view')
          return params
        },
        { replace: true },
      ),
    [setSearchParams],
  )

  const [startTime, setStartTime] = useState(() => new Date(Date.now() - 3600_000))
  const [aggFun, setAggFun] = useState<'AVG' | 'MAX'>('AVG')
  const [startFreq, setStartFreq] = useState(20_000_000)
  const [maxFreq, setMaxFreq] = useState(11_800_000_000)
  const [freqRes, setFreqRes] = useState(10_000_000)
  const [timeRes] = useState(60)

  const [loading, setLoading] = useState(false)
  const [isError, setIsError] = useState(false)
  const [statusMessage, setStatusMessage] = useState('Select a sensor and reload.')
  const [retrievalMs, setRetrievalMs] = useState(0)
  const [liveMode, setLiveMode] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)

  /** The last /spectrum/aggregated response, with its own start/resolution. */
  const [spec, setSpec] = useState<(WaterfallData & { bands?: AggregatedSpectrum['bands'] }) | null>(null)
  const matrix: SpectrumMatrix | null = spec?.values ?? null
  /** Plot area in pixels, reported by the waterfall; drives the zoom resolution. */
  const [maxNumVals, setMaxNumVals] = useState<[number, number]>([768, 60])
  const [colorprops, setColorprops] = useState({ median: -5000, high: 4000 })

  const [showBarplot, setShowBarplot] = useState(true)
  const [showOccupancy, setShowOccupancy] = useState(false)
  const [selFreq, setSelFreq] = useState<number | null>(null)
  const [selSnr, setSelSnr] = useState<number | null>(null)
  const [selTime, setSelTime] = useState<Date | null>(null)

  const occRef = useRef<HTMLCanvasElement>(null)

  // Track whether we've already done the initial auto-load so we don't repeat it.
  const autoLoadedRef = useRef(false)

  // Load the sensor catalog once, mirroring sen-time-select's initial fetch.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const list = await api.getSensors()
        if (cancelled) return
        const sensors = Array.isArray(list) ? list : []
        setAllSensors(sensors)
        // The public network list is the fallback when the catalog has no positions.
        let forCenter = sensors
        if (!sensorCluster(sensors)) {
          const stats = await api.getStats().catch(() => null)
          forCenter = Array.isArray(stats?.sensors) ? stats.sensors : []
        }
        if (cancelled) return
        setCenterSensors(forCenter)

        const paramSerial = searchParams.get('sensor')
        let picked = sensors.find((s) => String(s.serial) === paramSerial)
        if (!picked) picked = sensors.find((s) => s.uid === user?.username)
        if (!picked) picked = sensors[0]
        if (picked) {
          setSensor({
            serial: String(picked.serial ?? ''),
            name: picked.name ?? '',
            uid: picked.uid,
          })
        }
      } catch {
        if (!cancelled) setCenterSensors([])
        setStatusMessage('Could not load sensor list')
        setIsError(true)
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const load = useCallback(
    async (opts?: {
      startTime?: Date
      maxTime?: Date
      startFreq?: number
      maxFreq?: number
      freqRes?: number
      isUpdate?: boolean
    }) => {
      if (!sensor.serial) {
        setStatusMessage('Select a sensor')
        return
      }
      const st = opts?.startTime ?? startTime
      const sf = opts?.startFreq ?? startFreq
      const mf = opts?.maxFreq ?? maxFreq
      const fr = opts?.freqRes ?? freqRes
      const maxTime = opts?.maxTime ?? new Date(st.getTime() + 3600_000)

      setLoading(true)
      setIsError(false)
      setStatusMessage('')
      const t0 = Date.now()
      try {
        const data = await api.getSpectrum({
          sensor: sensor.serial,
          timeBegin: Math.floor(st.getTime() / 1000),
          timeEnd: Math.floor(maxTime.getTime() / 1000),
          freqMin: sf,
          freqMax: mf,
          aggFreq: fr,
          aggTime: timeRes,
          aggFun,
        })
        const m = extractSpectrumMatrix(data)
        setRetrievalMs(Date.now() - t0)
        if (m && m.length > 1 && (m[0]?.length ?? 0) > 1) {
          setSpec({
            startFreq: data.startFreq ?? sf,
            startTime: data.startTime ?? Math.floor(st.getTime() / 1000),
            freqRes: data.freqRes ?? fr,
            timeRes: data.timeRes ?? timeRes,
            noiseFloor: data.noiseFloor,
            values: m,
            bands: data.bands,
          })
          setStartFreq(sf)
          setMaxFreq(mf)
          setFreqRes(data.freqRes ?? fr)
          setStartTime(st)
        } else if (opts?.isUpdate && matrix) {
          // keep the current view when a zoom/drag returns nothing
          setSpec((prev) => (prev ? { ...prev } : prev))
          setStatusMessage('Could not zoom: No Data')
        } else {
          setSpec(null)
          setStatusMessage('No data')
        }
      } catch {
        setIsError(true)
        setStatusMessage('Request failed')
        setRetrievalMs(Date.now() - t0)
      } finally {
        setLoading(false)
      }
    },
    [sensor.serial, startTime, startFreq, maxFreq, freqRes, timeRes, aggFun, matrix],
  )

  // Live mode: reload every 30s, tracking the last hour.
  useEffect(() => {
    if (!liveMode) return
    const id = window.setInterval(() => {
      if (!loading) {
        void load({ startTime: new Date(Date.now() - (3600_000 - 120_000)) })
      }
    }, LIVE_POLL_MS)
    return () => window.clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveMode, loading])

  /** SNR graph: per-frequency mean over every time row in the waterfall's window. */
  const barPlotData: RowData | null = useMemo(() => {
    if (!spec || !matrix) return null
    const nFreq = matrix[0]?.length ?? 0
    const values: (number | null)[] = []
    for (let f = 0; f < nFreq; f++) {
      let sum = 0
      let n = 0
      for (const row of matrix) {
        const v = row[f]
        if (typeof v === 'number' && Number.isFinite(v)) {
          sum += v
          n++
        }
      }
      values.push(n ? sum / n : null)
    }
    return { startFreq: spec.startFreq, maxFreq: spec.maxFreq, freqRes: spec.freqRes, values }
  }, [spec, matrix])

  const occupancy = useMemo(
    () => (matrix ? occupancyPercents(matrix, OCCUPANCY_THRESHOLD_DB) : null),
    [matrix],
  )

  useEffect(() => {
    if (!occupancy || !occRef.current || !showOccupancy) return
    drawOccupancy(occRef.current, occupancy)
  }, [occupancy, showOccupancy])

  // Keep ?sensor= in step with the selection. Only touches the URL when it
  // differs, so it can't overwrite a navigation that is already under way.
  useEffect(() => {
    setSearchParams(
      (prev) => {
        if ((prev.get('sensor') ?? '') === (sensor.serial ?? '')) return prev
        const params = new URLSearchParams(prev)
        if (sensor.serial) params.set('sensor', sensor.serial)
        else params.delete('sensor')
        return params
      },
      { replace: true },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sensor.serial])

  useEffect(() => {
    if (view === 'map') setLiveMode(false)
  }, [view])

  // Auto-load the plot once the sensor serial is first resolved (e.g. from the URL ?sensor= param).
  useEffect(() => {
    if (!sensor.serial || autoLoadedRef.current) return
    autoLoadedRef.current = true
    void load({ startFreq: 0, maxFreq: 11_900_000_000, freqRes: 10_000_000 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sensor.serial])

  function isAllowedFreq(freq: number): boolean {
    if (isAdmin) return freq >= 10_000
    if (user?.username === sensor.uid) return freq >= 10_000
    return freq >= 100_000
  }

  function canZoomIn(): boolean {
    if (isAdmin) return freqRes > 10_000
    if (user?.username === sensor.uid) return freqRes > 10_000
    return freqRes > 100_000
  }

  const showZoomOut = freqRes !== 10_000_000

  /** specmon.js onZoom: pick the finest resolution that fits the plot width. */
  function onZoom(sf: number, mf: number, stSec?: number, mtSec?: number) {
    if (!Number.isFinite(sf) || !Number.isFinite(mf) || mf - sf <= 0) return
    let fr: number | null = null
    for (const cand of FREQ_RESOLUTIONS) {
      if ((mf - sf) / cand <= maxNumVals[0]) {
        fr = cand
        break
      }
    }
    if (fr == null) {
      setStatusMessage('after drag - Unable to find proper resolution')
      return
    }
    if (!isAllowedFreq(fr)) fr *= 10
    void load({
      startFreq: sf,
      maxFreq: mf,
      freqRes: fr,
      startTime: stSec != null ? new Date(stSec * 1000) : startTime,
      maxTime: mtSec != null ? new Date(mtSec * 1000) : undefined,
      isUpdate: true,
    })
  }

  /** specmon.js onBboxChange: the waterfall was dragged to a new window. */
  function onBboxChange(sf: number, mf: number, stSec: number, mtSec: number) {
    void load({
      startFreq: sf,
      maxFreq: mf,
      startTime: new Date(stSec * 1000),
      maxTime: new Date(mtSec * 1000),
      isUpdate: true,
    })
  }

  function onZoomIn() {
    if (freqRes === 10_000) return
    const cols = matrix?.[0]?.length ?? 0
    if (!cols) return
    const zFac = 3
    const newStart = Math.trunc(startFreq + (cols / zFac / 2) * freqRes)
    const newMax = Math.trunc(newStart + (cols / zFac) * freqRes)
    onZoom(newStart, newMax)
  }

  function onZoomOut() {
    if (freqRes === 10_000) return
    const cols = matrix?.[0]?.length ?? 0
    if (!cols) return
    const zFac = 3
    const newStart = startFreq - ((cols / 2) * zFac) * freqRes
    const newMax = startFreq + (cols * zFac - zFac) * freqRes
    onZoom(newStart, newMax)
  }

  /** How far one frequency step pans: three quarters of the visible span. */
  const freqStep = 0.75 * (matrix?.[0]?.length ?? 0) * freqRes

  function freqShift(direction: 1 | -1) {
    const cols = matrix?.[0]?.length ?? 0
    if (!cols) return
    const newStart = startFreq + direction * freqStep
    const newMax = newStart + cols * freqRes
    onZoom(newStart, newMax)
  }

  function resetPlot() {
    setStartFreq(0)
    setMaxFreq(11_900_000_000)
    setFreqRes(10_000_000)
    void load({ startFreq: 0, maxFreq: 11_900_000_000, freqRes: 10_000_000 })
  }

  const markers: MapMarker[] = useMemo(() => {
    const out: MapMarker[] = []
    for (const s of allSensors) {
      const lat = Number(s.position?.latitude ?? s.latitude ?? s.lat)
      const lon = Number(s.position?.longitude ?? s.longitude ?? s.lon)
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || s.serial === undefined) continue
      out.push({
        id: String(s.serial),
        lat,
        lon,
        label: s.name ?? String(s.serial),
        online: Boolean(s.sensing),
      })
    }
    return out
  }, [allSensors])

  // The spatial view opens where the data is, not on the selected sensor.
  const mapCenter: [number, number] = useMemo(
    () => (centerSensors && sensorCluster(centerSensors, { preferOnline: true })?.center) || DEFAULT_MAP_CENTER,
    [centerSensors],
  )

  const viewToggle = (
    <div className="ws-segmented" role="group" aria-label="Spectrum view">
      <button type="button" aria-pressed={view === 'time'} onClick={() => setView('time')}>
        <i className="fa-solid fa-clock" aria-hidden="true" /> Time view
      </button>
      <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}>
        <i className="fa-solid fa-layer-group" aria-hidden="true" /> Map view
      </button>
    </div>
  )

  if (view === 'map') {
    return (
      <div className="page-full specmon-page">
        <PageHeader
          title="Spatial view"
          lead="Aggregate spectrum measurements from geo-tagged sensors on an H3 grid."
          actions={viewToggle}
        />
        {/* Wait for the sensor list so the map opens on the data, not on the default. */}
        {centerSensors === null ? (
          <div className="es-loader" />
        ) : (
          <Suspense fallback={<div className="es-loader" />}>
            <SpecMonMapView center={mapCenter} occupancyThresholdDb={OCCUPANCY_THRESHOLD_DB} />
          </Suspense>
        )}
      </div>
    )
  }

  const stepButton = (label: string, title: string, onClick: () => void, disabled = false, icon?: string) => (
    <button type="button" className="btn btn-default btn-sm" title={title} disabled={disabled} onClick={onClick}>
      {icon && <i className={`fa-solid fa-${icon}`} aria-hidden="true" />}
      {label}
    </button>
  )

  return (
    <div className="page-full specmon-page">
      <PageHeader
        title="Spectrum Monitor"
        lead="Explore live and historical spectrum measurements as a waterfall, with the spectrum at any minute below."
        actions={viewToggle}
      />

      <div className="ws-stack">
        {/* controls: sensor/date/time + navigation/aggregation/live mode */}
        <section className="ws-card specmon-controls" aria-label="Plot controls">
          <form className="specmon-controls-row" onSubmit={(e) => e.preventDefault()}>
            <div className="ws-field specmon-sensor-field">
              <label className="ws-field-label" htmlFor="es-vals-sen">Sensor</label>
              <div className="input-group input-group-sm">
                <input
                  id="es-vals-sen"
                  className="form-control input-sm"
                  list="specmon-sensors"
                  value={sensor.name}
                  onChange={(e) => {
                    const name = e.target.value
                    const found = allSensors.find((s) => s.name === name)
                    setSensor(
                      found
                        ? { serial: String(found.serial ?? ''), name: found.name ?? '', uid: found.uid }
                        : { ...sensor, name },
                    )
                  }}
                  title="Select a sensor by typing its name in the field or click the button to open a map"
                />
                <datalist id="specmon-sensors">
                  {sensorOptions(allSensors).map((s) => (
                    <option key={s.id} value={allSensors.find((a) => String(a.serial) === s.id)?.name ?? s.label} />
                  ))}
                </datalist>
                <span className="input-group-btn">
                  <button
                    type="button"
                    className="btn btn-sm btn-default"
                    title="Pick a sensor on the map"
                    aria-label="Pick a sensor on the map"
                    onClick={() => setSenSelDialog(true)}
                  >
                    <i className="fa-solid fa-location-dot" aria-hidden="true" />
                  </button>
                </span>
              </div>
            </div>
            <div className="ws-field">
              <label className="ws-field-label" htmlFor="es-date">Date</label>
              <input
                id="es-date"
                type="date"
                className="form-control input-sm"
                value={startTime.toISOString().slice(0, 10)}
                onChange={(e) => {
                  const [y, m, d] = e.target.value.split('-').map(Number)
                  const next = new Date(startTime)
                  next.setFullYear(y, m - 1, d)
                  setStartTime(next)
                }}
              />
            </div>
            <div className="ws-field">
              <label className="ws-field-label" htmlFor="es-start-time">Start time</label>
              <input
                id="es-start-time"
                type="time"
                className="form-control input-sm"
                value={`${String(startTime.getHours()).padStart(2, '0')}:${String(startTime.getMinutes()).padStart(2, '0')}`}
                onChange={(e) => {
                  const [h, m] = e.target.value.split(':').map(Number)
                  const next = new Date(startTime)
                  next.setHours(h, m, 0, 0)
                  setStartTime(next)
                }}
              />
            </div>
            <div className="ws-field">
              <span className="ws-field-label" id="es-agg-label">Aggregation</span>
              <div className="ws-segmented" role="group" aria-labelledby="es-agg-label">
                {(['AVG', 'MAX'] as const).map((f) => (
                  <button key={f} type="button" aria-pressed={aggFun === f} onClick={() => setAggFun(f)}>
                    {f === 'AVG' ? 'Average' : 'Maximum'}
                  </button>
                ))}
              </div>
            </div>
            <div className="ws-spacer" />
            <div className="specmon-run">
              {loading && <span className="specmon-loading" role="status"><i className="fa-solid fa-circle-notch fa-spin" aria-hidden="true" /> Loading</span>}
              {!liveMode && (
                <button type="button" className="btn btn-default btn-sm" disabled={loading} onClick={() => load()}>
                  <i className="fa-solid fa-rotate-right" aria-hidden="true" /> Reload
                </button>
              )}
              <button
                type="button"
                className={`btn btn-sm ${liveMode ? 'btn-danger' : 'btn-primary'}`}
                aria-pressed={liveMode}
                title={`Follow the last hour, refreshing every ${LIVE_POLL_MS / 1000} seconds`}
                onClick={() => setLiveMode((v) => !v)}
              >
                <i className={`fa-solid fa-${liveMode ? 'stop' : 'play'}`} aria-hidden="true" /> {liveMode ? 'Stop live' : 'Go live'}
              </button>
            </div>
          </form>

          <div className="specmon-controls-row specmon-nav">
            <div className="specmon-step">
              <span className="ws-field-label" id="specmon-zoom-label">Zoom</span>
              <div className="specmon-step-group" role="group" aria-labelledby="specmon-zoom-label">
                {stepButton('Out', 'Zoom out', onZoomOut, !showZoomOut, 'magnifying-glass-minus')}
                {stepButton('In', 'Zoom in', onZoomIn, !canZoomIn(), 'magnifying-glass-plus')}
              </div>
            </div>
            <div className="specmon-step">
              <span className="ws-field-label" id="specmon-time-label">Time</span>
              <div className="specmon-step-group" role="group" aria-labelledby="specmon-time-label">
                {stepButton('−1 h', 'One hour earlier', () => load({ startTime: new Date(startTime.getTime() - 3600_000) }))}
                {stepButton('+1 h', 'One hour later', () => load({ startTime: new Date(startTime.getTime() + 3600_000) }))}
              </div>
            </div>
            <div className="specmon-step">
              <span className="ws-field-label" id="specmon-freq-label">Frequency</span>
              <div className="specmon-step-group" role="group" aria-labelledby="specmon-freq-label">
                {stepButton(
                  freqStep > 0 && showZoomOut ? `−${formatHz(freqStep)}` : '−',
                  'Pan to lower frequencies',
                  () => freqShift(-1),
                  !showZoomOut,
                )}
                {stepButton(
                  freqStep > 0 && showZoomOut ? `+${formatHz(freqStep)}` : '+',
                  'Pan to higher frequencies',
                  () => freqShift(1),
                  !showZoomOut,
                )}
              </div>
            </div>
            <button type="button" className="btn btn-default btn-sm" onClick={resetPlot}>
              <i className="fa-solid fa-arrows-rotate" aria-hidden="true" /> Reset view
            </button>
            <span className="specmon-hint">
              Drag to pan · Shift+drag to zoom a range · Ctrl+scroll to zoom
            </span>
            <div className="ws-spacer" />
            <button
              type="button"
              className="ws-icon-btn"
              title="Help"
              aria-label="Help"
              aria-expanded={helpOpen}
              onClick={() => setHelpOpen((v) => !v)}
            >
              <i className="fa-solid fa-circle-question" aria-hidden="true" />
            </button>
          </div>
        </section>

        <section className="ws-card" aria-label="Waterfall">
          <header className="ws-card-header">
            <div className="ws-card-title">
              <div>
                <h2>Waterfall</h2>
                <p>{statusMessage || 'Hover the plot to inspect a value.'}</p>
              </div>
            </div>
            <dl className="specmon-readout">
              <div><dt title="Time it took to query data from server">Retrieval</dt><dd>{retrievalMs} ms</dd></div>
              <div><dt>Resolution</dt><dd>{formatHz(freqRes)}</dd></div>
              <div><dt>Time</dt><dd>{selTime ? printDate(selTime) : '—'}</dd></div>
              <div><dt>Frequency</dt><dd>{selFreq != null ? formatHz(selFreq) : '—'}</dd></div>
              <div><dt>SNR</dt><dd>{selSnr != null ? `${selSnr.toFixed(1)} dB` : '—'}</dd></div>
            </dl>
          </header>
          <div className="ws-card-body specmon-waterfall">
            <EsWaterfall
              data={spec}
              bands={spec?.bands ?? null}
              colorLow={colorprops.median}
              colorHigh={colorprops.high}
              onColorChange={(median, high) => setColorprops({ median, high })}
              loading={loading}
              isError={isError}
              message={statusMessage}
              noMoveEvent={senSelDialog}
              selFreq={selFreq}
              onSelect={(sel) => {
                setSelFreq(sel?.freq ?? null)
                setSelTime(sel?.time ?? null)
                setSelSnr(sel?.snr ?? null)
              }}
              onZoom={onZoom}
              onBboxChange={onBboxChange}
              onMaxNumVals={setMaxNumVals}
            />
          </div>
        </section>

        <section className="ws-card" aria-label="Spectrum">
          <header className="ws-card-header">
            <div className="ws-card-title">
              <div>
                <h2>Spectrum</h2>
                <p>SNR across frequency for the minute under the cursor.</p>
              </div>
            </div>
            <button type="button" className="btn btn-default btn-sm" aria-expanded={showBarplot} onClick={() => setShowBarplot((v) => !v)}>
              {showBarplot ? 'Hide' : 'Show'}
            </button>
          </header>
          {showBarplot && (
            <div className="ws-card-body">
              <EsBarPlot
                data={barPlotData}
                ylim={YLIM}
                selFreq={selFreq}
                onSelect={(freq, value) => {
                  setSelFreq(freq)
                  setSelSnr(value)
                }}
              />
            </div>
          )}
        </section>

        <section className="ws-card" aria-label="Occupancy">
          <header className="ws-card-header">
            <div className="ws-card-title">
              <div>
                <h2>Occupancy</h2>
                <p>
                  {occupancy
                    ? `Total band occupancy ${(occupancy.reduce((a, b) => a + b, 0) / occupancy.length).toFixed(2)}%`
                    : 'Share of time each frequency is above the threshold.'}
                </p>
              </div>
            </div>
            <button type="button" className="btn btn-default btn-sm" aria-expanded={showOccupancy} onClick={() => setShowOccupancy((v) => !v)}>
              {showOccupancy ? 'Hide' : 'Show'}
            </button>
          </header>
          {showOccupancy && (
            <div className="ws-card-body">
              {occupancy ? (
                <canvas ref={occRef} style={{ width: '100%', height: 150, display: 'block' }} />
              ) : (
                <p className="muted" style={{ margin: 0 }}>Occupancy appears after a spectrum fetch.</p>
              )}
            </div>
          )}
        </section>
      </div>

      {senSelDialog && (
        <div className="modal-backdrop-custom" onClick={() => setSenSelDialog(false)}>
          <div className="modal-dialog-custom" role="dialog" aria-modal="true" aria-labelledby="specmon-pick-title" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title" id="specmon-pick-title">Select a sensor</h3>
            </div>
            <div className="modal-body">
              <p className="muted" style={{ marginTop: 0 }}>
                Click a marker to choose it{sensor.name ? <> — currently <strong>{sensor.name}</strong></> : null}.
              </p>
              <LeafletMap
                markers={markers}
                fitToMarkers
                height={360}
                onMarkerClick={(m) => {
                  const found = allSensors.find((s) => String(s.serial) === String(m.id))
                  if (found) {
                    setSensor({
                      serial: String(found.serial ?? ''),
                      name: found.name ?? '',
                      uid: found.uid,
                    })
                  }
                }}
              />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-default" onClick={() => setSenSelDialog(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setSenSelDialog(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {helpOpen && (
        <div className="specmon-help" role="status">
          <button
            type="button"
            className="close"
            aria-label="Close help"
            onClick={() => setHelpOpen(false)}
          >
            &times;
          </button>
          <strong>Using the waterfall</strong>
          <p>
            Hover the waterfall to inspect a value and see that minute&apos;s
            spectrum below. Drag the waterfall to move in frequency and time,
            Shift+drag to zoom into a frequency range, or hold Ctrl while
            scrolling to zoom in and out. Reset view returns to the full view.
          </p>
        </div>
      )}
    </div>
  )
}
