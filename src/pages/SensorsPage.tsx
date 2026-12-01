import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import type { ControllerInfo, Sensor, SensorStatusEntry } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { EsLeafletMap, type MapSensor } from '../components/EsLeafletMap'
import { PageHeader } from '../components/PageHeader'
import { Card, EmptyState, Metric, Pill } from '../components/Workspace'

const POLL_MS = 10_000
const LIVE_POLL_MS = 2_000

function coordsOf(s: Sensor): { lat: number; lon: number } | null {
  const lat = Number(s.position?.latitude ?? s.latitude ?? s.lat)
  const lon = Number(s.position?.longitude ?? s.longitude ?? s.lon)
  if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon }
  return null
}

function fmtDate(epochSeconds?: number | string | null): string {
  if (!epochSeconds) return ''
  const d = new Date(Number(epochSeconds) * 1000)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function fmtDateTime(epochSeconds?: number | string | null): string {
  if (!epochSeconds) return ''
  const d = new Date(Number(epochSeconds) * 1000)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  )
}

/** Status chip; the rules mirror the original sensormap template. */
function StatusLabel({
  sensor,
  controller,
}: {
  sensor: Sensor
  controller?: ControllerInfo
}) {
  if (sensor.sensing && !sensor.liveDecoding) {
    return <Pill tone="green" title="Sensor is sending data for a campaign">Sensing</Pill>
  }
  if (sensor.sensing && sensor.liveDecoding) {
    return <Pill tone="violet" title="Sensor is live decoding">Live decoding</Pill>
  }
  if (!controller || controller.Status === 'OFF') {
    return <Pill tone="grey" title="Sensor is not connected">Offline</Pill>
  }
  if (controller.Status === 'ERROR') {
    return <Pill tone="red" title="Sensor is in an error state">Error</Pill>
  }
  return <Pill tone="blue">{controller.Status}</Pill>
}

function LastStatusCell({ sensor }: { sensor: Sensor }) {
  if (!sensor.lastConnectionEvent) {
    return (
      <span className="ws-secondary" title="Sensor has never sent any data">Never</span>
    )
  }
  return (
    <span
      className="ws-secondary"
      title={
        sensor.sensing
          ? 'Time since sensor is sending data'
          : 'Last time sensor sent data'
      }
    >
      {fmtDateTime(sensor.lastConnectionEvent)}
    </span>
  )
}

function PositionBadge({ sensor }: { sensor: Sensor }) {
  if (sensor.mobile) {
    return (
      <Pill tone="amber" title="Live GPS position, updated every few seconds">Mobile · live GPS</Pill>
    )
  }
  const indoor = Boolean(sensor.position?.indoor)
  return (
    <span className="sensor-position">
      <i className={`fa-solid fa-${indoor ? 'house' : 'tree'}`} aria-hidden="true" />
      {indoor ? 'Indoor' : 'Outdoor'}
    </span>
  )
}

function RowActions({ sensor, editable }: { sensor: Sensor; editable: boolean }) {
  return (
    <span className="ws-row-actions">
      {editable && (
        <Link to={`/sensors/${sensor.id}`} className="ws-icon-btn" title="Edit sensor" aria-label={`Edit ${sensor.name ?? 'sensor'}`}>
          <i className="fa-solid fa-pen" aria-hidden="true" />
        </Link>
      )}
      <Link to={`/specmon?sensor=${sensor.serial}`} className="ws-icon-btn has-label" title="Open in Spectrum Monitor">
        <i className="fa-solid fa-wave-square" aria-hidden="true" />
        Spectrum
      </Link>
      <Link to={`/spectrum-decoder?sensor=${sensor.serial}`} className="ws-icon-btn has-label" title="Open in Spectrum Decoder">
        <i className="fa-solid fa-satellite-dish" aria-hidden="true" />
        Decoder
      </Link>
    </span>
  )
}

type Column = 'serial' | 'name' | 'operator' | 'position' | 'deployed' | 'firmware' | 'status' | 'last'
const COLUMN_TITLES: Record<Column, string> = {
  serial: 'Serial', name: 'Name', operator: 'Operator', position: 'Position', deployed: 'Deployed',
  firmware: 'Firmware', status: 'Status', last: 'Last report',
}

function SensorTable({
  sensors,
  columns,
  editable,
  selectedSerial,
  statusMap,
  onSelect,
  onStatus,
  empty,
}: {
  sensors: Sensor[]
  columns: Column[]
  editable: boolean
  selectedSerial: string | null
  statusMap: Record<string, ControllerInfo>
  onSelect: (s: Sensor) => void
  onStatus: (s: Sensor) => void
  empty: string
}) {
  if (sensors.length === 0) {
    return <EmptyState icon="tower-broadcast" title={empty} />
  }
  const cell = (s: Sensor, c: Column) => {
    switch (c) {
      case 'serial': return <span className="ws-mono">{s.serial}</span>
      case 'name': return <strong className="sensor-name">{s.name}</strong>
      case 'operator': return <span title={s.operator ?? undefined}>{s.uid}</span>
      case 'position': return <PositionBadge sensor={s} />
      case 'deployed': return <span className="ws-secondary">{fmtDate(s.deployed) || '—'}</span>
      case 'firmware': return <span className="ws-mono">{statusMap[String(s.serial)]?.SoftwareInfo?.ElectrosensePackage ?? '—'}</span>
      case 'status': return (
        <button type="button" className="sensor-status-btn" onClick={(e) => { e.stopPropagation(); onStatus(s) }} title="Show administrative details">
          <StatusLabel sensor={s} controller={statusMap[String(s.serial)]} />
        </button>
      )
      case 'last': return <LastStatusCell sensor={s} />
    }
  }
  return (
    <div className="ws-table-wrap">
      <table className="table table-hover table-pointer sensors-table">
        <thead>
          <tr>
            {columns.map((c) => <th key={c}>{COLUMN_TITLES[c]}</th>)}
            <th><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {sensors.map((s) => (
            <tr
              key={String(s.serial)}
              className={selectedSerial === String(s.serial) ? 'active' : undefined}
              onClick={() => onSelect(s)}
            >
              {columns.map((c) => <td key={c}>{cell(s, c)}</td>)}
              <td className="text-right" onClick={(e) => e.stopPropagation()}>
                <RowActions sensor={s} editable={editable} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function SensorsPage() {
  const { user, isAdmin } = useAuth()
  const [sensors, setSensors] = useState<Sensor[]>([])
  const [statusMap, setStatusMap] = useState<Record<string, ControllerInfo>>({})
  const [selected, setSelected] = useState<Sensor | null>(null)
  const [search, setSearch] = useState('')
  const [statusDialog, setStatusDialog] = useState<Sensor | null>(null)

  // /sensor/status/list carries both the sensor metadata and the controller
  // status, so it is the single source for this page (as in sensormap.js).
  const load = useCallback(async () => {
    try {
      const list = (await api.getSensorStatus()) as SensorStatusEntry[]
      if (!Array.isArray(list)) return
      const map: Record<string, ControllerInfo> = {}
      for (const entry of list) {
        const serial = entry.staticInfo?.serial
        if (serial !== undefined && serial !== null) {
          map[String(serial)] = (entry.controllerInfo ?? {}) as ControllerInfo
        }
      }
      setStatusMap(map)
      setSensors(list.map((e) => e.staticInfo).filter(Boolean) as Sensor[])
    } catch {
      // keep the previous list on a failed poll
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // poll faster while a sensor reports a live GPS position, so its marker follows it
  const anyMobile = sensors.some((s) => s.mobile)
  useEffect(() => {
    const id = window.setInterval(() => void load(), anyMobile ? LIVE_POLL_MS : POLL_MS)
    return () => window.clearInterval(id)
  }, [load, anyMobile])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return sensors
    return sensors.filter((s) =>
      JSON.stringify(s).toLowerCase().includes(q),
    )
  }, [sensors, search])

  const mySensors = useMemo(
    () => filtered.filter((s) => s.uid === user?.username),
    [filtered, user],
  )
  const otherSensors = useMemo(
    () => filtered.filter((s) => s.uid !== user?.username),
    [filtered, user],
  )

  const mapSensors: MapSensor[] = useMemo(() => {
    const out: MapSensor[] = []
    for (const s of sensors) {
      const gps = statusMap[String(s.serial)]?.Position
      const c = gps ? { lat: gps.Latitude, lon: gps.Longitude } : coordsOf(s)
      if (!c || s.serial === undefined) continue
      // EsLeafletMap reads position.latitude/longitude
      out.push({
        ...s,
        position: { ...(s.position ?? {}), latitude: c.lat, longitude: c.lon },
      })
    }
    return out
  }, [sensors, statusMap])

  const statusRows = statusDialog
    ? statusMap[String(statusDialog.serial)]
    : undefined

  const online = sensors.filter((s) => s.sensing).length
  const mobileCount = sensors.filter((s) => s.mobile).length
  const selectedSerial = selected ? String(selected.serial) : null
  const tableProps = {
    selectedSerial,
    statusMap,
    onSelect: setSelected,
    onStatus: setStatusDialog,
  }

  return (
    <div className="page-wide sensors-page">
      <PageHeader
        title="Sensors"
        lead="Every sensor in the network, with live status. Select a row to locate it on the map."
        actions={
          <Link to="/sensors/add" className="btn btn-primary">
            <i className="fa-solid fa-plus" aria-hidden="true" /> Add sensor
          </Link>
        }
      />

      <div className="ws-stack">
        <div className="ws-metrics">
          <Metric label="Registered sensors" value={sensors.length} icon="tower-broadcast" />
          <Metric label="Sensing now" value={online} icon="signal" note={sensors.length ? `${Math.round((online / sensors.length) * 100)}% of the network` : undefined} />
          {isAdmin ? (
            <Metric label="Offline" value={sensors.length - online} icon="plug-circle-xmark" />
          ) : (
            <Metric label="My sensors" value={sensors.filter((s) => s.uid === user?.username).length} icon="user" />
          )}
          <Metric label="Mobile sensors" value={mobileCount} icon="location-crosshairs" note={mobileCount ? 'Positions refresh every 2 s' : undefined} />
        </div>

        <Card
          title="Network map"
          description={selected ? `Selected: ${selected.name ?? selected.serial}` : 'Click a marker to select a sensor.'}
          icon="map-location-dot"
          flush
          actions={selected ? (
            <button type="button" className="btn btn-default btn-sm" onClick={() => setSelected(null)}>Clear selection</button>
          ) : undefined}
        >
          <div className="sensors-map-col">
            <EsLeafletMap
              sensors={mapSensors}
              scrolling
              fitCluster
              selectedSerial={selectedSerial}
              height="100%"
              onSelect={(serial) => {
                const found = sensors.find((s) => String(s.serial) === serial)
                setSelected(found ?? null)
              }}
            />
          </div>
        </Card>

        {(() => {
          const search_ = (
            <label className="ws-search">
              <span className="sr-only">Search sensors</span>
              <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
              <input
                type="search"
                className="form-control input-sm"
                placeholder="Search by name, serial, operator…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          )
          if (isAdmin) {
            return (
              <Card title="All sensors" description={`${filtered.length} of ${sensors.length} shown`} icon="list" flush actions={search_}>
                <SensorTable {...tableProps} sensors={filtered} editable columns={['serial', 'name', 'operator', 'position', 'deployed', 'firmware', 'status', 'last']} empty="No sensors match your search" />
              </Card>
            )
          }
          return (
            <>
              <Card title="My sensors" description="Sensors you operate" icon="user" flush actions={search_}>
                <SensorTable {...tableProps} sensors={mySensors} editable columns={['serial', 'name', 'position', 'deployed', 'status', 'last']} empty={search ? 'No sensors match your search' : 'You have not registered a sensor yet'} />
              </Card>
              <Card title="Other sensors" description="Sensors operated by the community" icon="users" flush>
                <SensorTable {...tableProps} sensors={otherSensors} editable={false} columns={['name', 'position', 'deployed', 'status', 'last']} empty="No sensors match your search" />
              </Card>
            </>
          )
        })()}
      </div>

      {statusDialog && statusRows && (
        <div
          className="modal-backdrop-custom"
          onClick={() => setStatusDialog(null)}
        >
          <div className="modal-dialog-custom" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title">{statusDialog.name ?? 'Sensor'} · administrative details</h3>
            </div>
            <div className="modal-body">
              <h4>Status</h4>
              <table className="table table-condensed sensor-detail-table">
                <tbody>
                  {Object.entries(statusRows).map(([k, v]) => (
                    <tr key={k}>
                      <td>
                        <strong>{k}</strong>
                      </td>
                      <td>{v === null || v === undefined ? '' : String(v)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <h4>Information</h4>
              <table className="table table-condensed sensor-detail-table">
                <tbody>
                  {Object.entries(statusDialog).map(([k, v]) => (
                    <tr key={k}>
                      <td>
                        <strong>{k}</strong>
                      </td>
                      <td>
                        {v === null || v === undefined
                          ? ''
                          : typeof v === 'object'
                            ? JSON.stringify(v)
                            : String(v)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="modal-footer">
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => setStatusDialog(null)}
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
