import { PageHeader } from '../components/PageHeader'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'

function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export default function SensorTokenPage() {
  const [token, setToken] = useState<{ value: string } | null>(null)
  const [expirationDate, setExpirationDate] = useState<number | null>(null)
  const [expires, setExpires] = useState<string | null>(null)
  const intervalRun = useRef(0)

  async function updateToken(force: boolean) {
    const resp = await api.getRegistrationToken(force)
    setToken({ value: resp.value })
    setExpirationDate(new Date(resp.validUntil).getTime())
  }

  function getToken() {
    void updateToken(false)
  }

  function newToken() {
    setToken(null)
    setExpirationDate(null)
    setExpires(null)
    void updateToken(true)
  }

  useEffect(() => {
    getToken()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const id = window.setInterval(() => {
      if (expirationDate == null) return

      if (expirationDate <= Date.now()) {
        setToken(null)
        setExpirationDate(null)
        setExpires(null)
        getToken()
        return
      }

      intervalRun.current += 1
      if (intervalRun.current % 10 === 0) {
        getToken()
      }

      setExpires(formatRemaining(expirationDate - Date.now()))
    }, 500)
    return () => window.clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expirationDate])

  return (
    <div className="page-narrow">
      <PageHeader
        title="Registration token"
        lead="Enter this token on your sensor to connect it to your SpecScape account."
      />
      <section className="ws-card token-card">
        {token !== null ? (
          <>
            <span className="ws-field-label">Your token</span>
            <p className="token-value">{token.value}</p>
            {expires !== null ? <p className="ws-secondary token-expiry"><i className="fa-regular fa-clock" aria-hidden="true" /> Expires in {expires}</p> : null}
            <button className="btn btn-default btn-sm" onClick={newToken}>
              <i className="fa-solid fa-rotate" aria-hidden="true" /> Generate a new token
            </button>
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}>Loading…</p>
        )}
      </section>
    </div>
  )
}
