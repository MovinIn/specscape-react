import { PageHeader } from '../components/PageHeader'
import { SERIES_COLORS } from '../components/chartColors'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api/client'
import type { Sensor } from '../api/types'
import { formatHz } from '../lib/spectrum'

const CANVAS_FONT = "Inter, -apple-system, 'Segoe UI', sans-serif"
/** Series colours: categorical slots 1 and 2 (see chartTheme.ts). */
const OCC_COLOR = SERIES_COLORS[0]
const AVG_COLOR = SERIES_COLORS[1]

type Point = { x: number; y: number }

/** Exact port of the FCO algorithm in channel-occupancy.js `newSpectrumData`. */
function computeFco(
  values: (number | null)[][],
  startTime: number,
  timeRes: number,
  threshold: number,
  interval: number,
): Point[] {
  const measurementsPerInterval = interval
  const fco: Point[] = []
  for (
    let t = 0;
    t < values.length - measurementsPerInterval;
    t += measurementsPerInterval
  ) {
    const bucket = values.slice(t, t + measurementsPerInterval)
    const bucketUsage =
      (bucket.reduce(
        (acc, row) =>
          acc + (row.some((v) => v != null && v > threshold) ? 1 : 0),
        0,
      ) /
        bucket.length) *
      100
    fco.push({ x: 1000 * (startTime + t * timeRes), y: bucketUsage })
  }
  return fco
}

/** Exact port of `movingWindowAvg` in channel-occupancy.js. */
function movingWindowAvg(arr: Point[], step: number): Point[] {
  return arr.map((_, idx) => {
    const wnd = arr.slice(idx - step, idx + step + 1).map((p) => p.y)
    let result = wnd.reduce((a, b) => a + b, 0) / wnd.length
    if (Number.isNaN(result)) result = arr[idx].y
    return { x: arr[idx].x, y: result }
  })
}

function drawChart(
  canvas: HTMLCanvasElement,
  fco: Point[],
  mavg: Point[],
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const dpr = window.devicePixelRatio || 1
  const cssW = canvas.clientWidth || 640
  const cssH = 350
  canvas.width = Math.floor(cssW * dpr)
  canvas.height = Math.floor(cssH * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cssW, cssH)

  const padL = 50
  const padR = 20
  const padT = 20
  const padB = 30
  const plotW = cssW - padL - padR
  const plotH = cssH - padT - padB

  ctx.strokeStyle = '#e6ecf1'
  ctx.fillStyle = '#697a8a'
  ctx.font = `11px ${CANVAS_FONT}`
  ctx.lineWidth = 1
  for (let i = 0; i <= 5; i++) {
    const pct = i * 20
    const y = padT + plotH - (pct / 100) * plotH
    ctx.beginPath()
    ctx.moveTo(padL, y)
    ctx.lineTo(padL + plotW, y)
    ctx.stroke()
    ctx.fillText(`${pct}%`, 8, y + 3)
  }

  if (!fco.length) {
    ctx.fillStyle = '#697a8a'
    ctx.font = `13px ${CANVAS_FONT}`
    ctx.fillText('No data for the selected range', padL + 10, padT + plotH / 2)
    return
  }

  const xMin = fco[0].x
  const xMax = fco[fco.length - 1].x || xMin + 1
  const xScale = (x: number) =>
    padL + ((x - xMin) / Math.max(1, xMax - xMin)) * plotW
  const yScale = (y: number) => padT + plotH - (y / 100) * plotH

  function drawSeries(points: Point[], color: string, width: number) {
    ctx!.strokeStyle = color
    ctx!.lineWidth = width
    ctx!.beginPath()
    points.forEach((p, i) => {
      const x = xScale(p.x)
      const y = yScale(p.y)
      if (i === 0) ctx!.moveTo(x, y)
      else ctx!.lineTo(x, y)
    })
    ctx!.stroke()
  }

  drawSeries(fco, OCC_COLOR, 1.5)
  drawSeries(mavg, AVG_COLOR, 2)

  // x-axis time labels (HH:MM), a handful evenly spaced
  ctx.fillStyle = '#697a8a'
  ctx.font = `11px ${CANVAS_FONT}`
  ctx.textAlign = 'center'
  const labelCount = Math.min(6, fco.length)
  for (let i = 0; i < labelCount; i++) {
    const idx = Math.floor((i / Math.max(1, labelCount - 1)) * (fco.length - 1))
    const p = fco[idx]
    const d = new Date(p.x)
    const label = d.toTimeString().slice(0, 5)
    ctx.fillText(label, xScale(p.x), padT + plotH + 16)
  }
  ctx.textAlign = 'left'
}

/** Exact port of channel-occupancy.html / channel-occupancy.js (ChanOccupancyController). */
export default function OccupancyPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const [sensors, setSensors] = useState<Sensor[]>([])
  const [sensorSerial, setSensorSerial] = useState('202481591931210')
  const [sensorName, setSensorName] = useState('')

  const [startTime, setStartTime] = useState(() => {
    const d = Date.now()
    return d - (d % 86400000)
  })
  const timeRes = 60

  const [centerFreq, setCenterFreq] = useState(420_000_000)
  const [chanWidth, setChanWidth] = useState(20_000_000)
  const [threshold, setThreshold] = useState(15)
  const [interval, setIntervalMin] = useState(5)

  const [isLoading, setIsLoading] = useState(false)
  const [retrievalTime, setRetrievalTime] = useState<number | null>(null)
  const [rawValues, setRawValues] = useState<(number | null)[][] | null>(null)
  const [dataStartTime, setDataStartTime] = useState(0)
  const [dataTimeRes, setDataTimeRes] = useState(60)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const list = await api.getSensors()
        if (!cancelled) setSensors(Array.isArray(list) ? list : [])
      } catch {
        /* keep default serial */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const loadData = useCallback(async () => {
    if (startTime > Date.now()) return
    const minFreq = centerFreq - chanWidth / 2
    const maxFreq = centerFreq + chanWidth / 2 - 10000

    setIsLoading(true)
    setRetrievalTime(null)
    const started = Date.now()
    try {
      const data = await api.getSpectrum({
        sensor: sensorSerial,
        timeBegin: Math.floor(startTime / 1000),
        timeEnd: Math.floor(startTime / 1000) + 86400,
        freqMin: Math.round(minFreq),
        freqMax: Math.round(maxFreq),
        aggFreq: Math.round(maxFreq - minFreq),
        aggTime: timeRes,
        aggFun: 'AVG',
      })
      if (data?.values?.length) {
        setRawValues(data.values)
        setDataStartTime(data.startTime ?? Math.floor(startTime / 1000))
        setDataTimeRes(data.timeRes ?? timeRes)
      } else {
        setRawValues([])
      }
    } catch {
      setRawValues([])
    } finally {
      setRetrievalTime(Date.now() - started)
      setIsLoading(false)
    }
  }, [sensorSerial, startTime, centerFreq, chanWidth])

  useEffect(() => {
    void loadData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sensorSerial, startTime, centerFreq, chanWidth])

  const { fco, mavg } = useMemo(() => {
    if (!rawValues || !rawValues.length) return { fco: [], mavg: [] }
    const fcoSeries = computeFco(
      rawValues,
      dataStartTime,
      dataTimeRes,
      threshold,
      interval,
    )
    return { fco: fcoSeries, mavg: movingWindowAvg(fcoSeries, 5) }
  }, [rawValues, dataStartTime, dataTimeRes, threshold, interval])

  useEffect(() => {
    if (!canvasRef.current) return
    drawChart(canvasRef.current, fco, mavg)
  }, [fco, mavg])

  function loadFreqRange(minFreq: number, maxFreq: number) {
    const width = maxFreq - minFreq
    setChanWidth(width)
    setCenterFreq(Math.floor(minFreq + width / 2))
  }

  return (
    <div className="page-full occupancy-page">
      <PageHeader
        title="Channel occupancy"
        lead="How often a channel is busy over a day. A channel counts as occupied while its power is above the threshold, averaged over each integration interval."
      />

      <div className="ws-stack">
        <section className="ws-card specmon-controls" aria-label="Occupancy settings">
          <form className="specmon-controls-row" onSubmit={(e) => { e.preventDefault(); void loadData() }}>
            <div className="ws-field specmon-sensor-field">
              <label className="ws-field-label" htmlFor="occ-sensor-name">Sensor</label>
              <input
                id="occ-sensor-name"
                className="form-control input-sm"
                list="occ-sensor-list"
                value={sensorName}
                placeholder={sensorSerial}
                onChange={(e) => {
                  setSensorName(e.target.value)
                  const match = sensors.find((s) => s.name === e.target.value)
                  if (match?.serial != null) setSensorSerial(String(match.serial))
                }}
              />
              <datalist id="occ-sensor-list">
                {sensors
                  .filter((s) => s.name)
                  .map((s) => (
                    <option key={String(s.serial ?? s.name)} value={s.name} />
                  ))}
              </datalist>
            </div>
            <div className="ws-field">
              <label className="ws-field-label" htmlFor="occ-date">Date</label>
              <input
                id="occ-date"
                type="date"
                className="form-control input-sm"
                value={new Date(startTime).toISOString().slice(0, 10)}
                onChange={(e) => {
                  if (!e.target.value) return
                  const next = new Date(e.target.value).getTime()
                  if (Number.isFinite(next)) setStartTime(next)
                }}
              />
            </div>
            <div className="ws-field">
              <label className="ws-field-label" htmlFor="occ-center">Center frequency (MHz)</label>
              <input
                id="occ-center"
                type="number"
                className="form-control input-sm occ-num"
                value={centerFreq / 1_000_000}
                disabled={isLoading}
                onChange={(e) =>
                  setCenterFreq((Number(e.target.value) || 0) * 1_000_000)
                }
              />
            </div>
            <div className="ws-field">
              <label className="ws-field-label" htmlFor="occ-bw">Bandwidth (MHz)</label>
              <input
                id="occ-bw"
                type="number"
                className="form-control input-sm occ-num"
                value={chanWidth / 1_000_000}
                disabled={isLoading}
                onChange={(e) =>
                  setChanWidth((Number(e.target.value) || 0) * 1_000_000)
                }
              />
            </div>
            <div className="ws-spacer" />
            <button className="btn btn-primary btn-sm" type="submit" disabled={isLoading}>
              <i className="fa-solid fa-rotate-right" aria-hidden="true" /> Reload
            </button>
          </form>
          <div className="specmon-controls-row occ-ranges">
            <div className="ws-field occ-range">
              <label className="ws-field-label" htmlFor="occ-threshold">
                Occupancy threshold <span className="occ-range-value">{threshold} dB</span>
              </label>
              <input
                id="occ-threshold"
                type="range"
                min={0}
                max={70}
                value={threshold}
                disabled={isLoading}
                onChange={(e) => setThreshold(Number(e.target.value))}
              />
            </div>
            <div className="ws-field occ-range">
              <label className="ws-field-label" htmlFor="occ-interval">
                Integration interval <span className="occ-range-value">{interval} min</span>
              </label>
              <input
                id="occ-interval"
                type="range"
                min={1}
                max={60}
                value={interval}
                disabled={isLoading}
                onChange={(e) => setIntervalMin(Number(e.target.value))}
              />
            </div>
          </div>
        </section>

        <section className="ws-card" aria-label="Channel occupancy chart">
          <header className="ws-card-header">
            <div className="ws-card-title">
              <div>
                <h2>Occupancy over time</h2>
                <p>
                  Channel {formatHz(centerFreq - chanWidth / 2)} – {formatHz(centerFreq + chanWidth / 2)}
                </p>
                <ul className="ws-legend">
                  <li><span style={{ background: OCC_COLOR }} aria-hidden="true" />Occupancy</li>
                  <li><span className="is-thick" style={{ background: AVG_COLOR }} aria-hidden="true" />Moving average</li>
                </ul>
              </div>
            </div>
            {retrievalTime != null ? (
              <div className="ws-toolbar">
                <dl className="specmon-readout">
                  <div><dt>Retrieval</dt><dd>{retrievalTime} ms</dd></div>
                </dl>
                <button
                  type="button"
                  className="btn btn-default btn-sm"
                  onClick={() => loadFreqRange(centerFreq - chanWidth / 2, centerFreq + chanWidth / 2)}
                >
                  Reload range
                </button>
              </div>
            ) : null}
          </header>
          <div className="ws-card-body occ-chart">
            <canvas
              ref={canvasRef}
              style={{ width: '100%', minHeight: 350, paddingLeft: 75 }}
            />
            {isLoading ? (
              <div className="occ-loading" role="status">
                <i className="fa-solid fa-circle-notch fa-spin" aria-hidden="true" /> Loading…
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  )
}
