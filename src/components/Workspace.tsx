import type { ReactNode } from 'react'

/** White bordered section with an optional title row; the workspace's basic container. */
export function Card({
  title,
  description,
  icon,
  actions,
  children,
  flush,
  className = '',
}: {
  title?: ReactNode
  description?: ReactNode
  icon?: string
  actions?: ReactNode
  children: ReactNode
  /** Remove body padding, e.g. for edge-to-edge tables and maps. */
  flush?: boolean
  className?: string
}) {
  return (
    <section className={`ws-card ${className}`}>
      {(title || actions) && (
        <header className="ws-card-header">
          <div className="ws-card-title">
            {icon && (
              <span className="tool-icon ws-card-icon">
                <i className={`fa-solid fa-${icon}`} aria-hidden="true" />
              </span>
            )}
            <div>
              {title && <h2>{title}</h2>}
              {description && <p>{description}</p>}
            </div>
          </div>
          {actions && <div className="ws-card-actions">{actions}</div>}
        </header>
      )}
      <div className={`ws-card-body${flush ? ' is-flush' : ''}`}>{children}</div>
    </section>
  )
}

/** Headline number tile, styled like the home page network statistics. */
export function Metric({
  label,
  value,
  note,
  icon,
}: {
  label: string
  value: ReactNode
  note?: ReactNode
  icon?: string
}) {
  return (
    <div className="ws-metric">
      <div>
        <span className="ws-metric-label">{label}</span>
        <strong className="ws-metric-value">{value}</strong>
        {note && <span className="ws-metric-note">{note}</span>}
      </div>
      {icon && (
        <span className="tool-icon">
          <i className={`fa-solid fa-${icon}`} aria-hidden="true" />
        </span>
      )}
    </div>
  )
}

export type Tone = 'green' | 'blue' | 'red' | 'amber' | 'grey' | 'violet'

/** Status chip with a dot so state is never colour-only. */
export function Pill({ tone = 'grey', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`ws-pill is-${tone}`} title={title}>
      {children}
    </span>
  )
}

export function EmptyState({
  title,
  description,
  icon = 'inbox',
  children,
}: {
  title: string
  description?: ReactNode
  icon?: string
  children?: ReactNode
}) {
  return (
    <div className="ws-empty">
      <span className="tool-icon">
        <i className={`fa-solid fa-${icon}`} aria-hidden="true" />
      </span>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {children}
    </div>
  )
}
