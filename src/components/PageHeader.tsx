import type { ReactNode } from 'react'

type PageHeaderProps = {
  title: string
  lead?: ReactNode
  /** Buttons or controls aligned to the right of the title. */
  actions?: ReactNode
}

export function PageHeader({ title, lead, actions }: PageHeaderProps) {
  return (
    <header className="page-header ws-header">
      <div className="ws-header-text">
        <h1>{title}</h1>
        {lead ? <p className="ws-lead">{lead}</p> : null}
      </div>
      {actions ? <div className="ws-header-actions">{actions}</div> : null}
    </header>
  )
}

export default PageHeader
