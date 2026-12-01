import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Inbox, X } from 'lucide-react'
import { cloneElement, isValidElement, useEffect, useId, useRef } from 'react'
import { dateTime, span, statuses } from '../format.js'

export function PageHeading({ title, description, children }) {
  return <div className="page-heading">
    <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {children && <div className="heading-actions">{children}</div>}
  </div>
}

export function Panel({ title, actions, className = '', children }) {
  return <section className={`panel ${className}`}>
    {title && <div className="panel-heading"><h2>{title}</h2>{actions}</div>}
    {children}
  </section>
}

export function Status({ value }) {
  return <span className={`rfi-status status-${value?.toLowerCase()}`}>{statuses[value] ?? value}</span>
}

export function Field({ label, children, hint, className = '' }) {
  const id = useId()
  const isControl = isValidElement(children) && ['input', 'select', 'textarea'].includes(children.type)
  const control = isControl ? cloneElement(children, { 'aria-labelledby': id, 'aria-describedby': hint ? `${id}-hint` : undefined }) : children
  return <label className={`field ${className}`}><span id={id}>{label}</span>{control}{hint && <small id={`${id}-hint`}>{hint}</small>}</label>
}

export function Feedback({ error, success, onRetry }) {
  if (!error && !success) return null
  const details = error?.details
  const lines = [
    ...(details?.missingRanges ?? []).map((range) => `${details.lowerLayerCode} missing approval on ${span(range)}`),
    ...(details?.curingRanges ?? []).map((range) => `${span(range)} cures at ${dateTime(range.readyAt)} IST`),
    ...(details?.conflicts ?? []).map((range) => `Overlapping chainage ${span(range)}`),
    ...(details?.issues ?? []).map(({ row, path, field, message }) => [row ? `Row ${row}` : '', field ?? path?.join('.'), message].filter(Boolean).join(' · ')),
  ]
  const Icon = error ? AlertCircle : CheckCircle2
  return <div className={`feedback ${error ? 'feedback-error' : 'feedback-success'}`} role={error ? 'alert' : 'status'}>
    <Icon size={18} />
    <div><strong>{error?.message ?? success}</strong>
      {lines.length > 0 && <ul>{lines.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ul>}
    </div>
    {onRetry && <button type="button" className="btn btn-sm btn-ghost" onClick={onRetry}>Retry</button>}
  </div>
}

export function Empty({ title = 'Nothing to show yet', description }) {
  return <div className="empty"><Inbox size={24} /><strong>{title}</strong>{description && <p>{description}</p>}</div>
}

export function DataView({ query, empty, children }) {
  if (query.loading) return <div className="empty" role="status"><span className="loading loading-spinner loading-sm" /> Loading…</div>
  if (query.error) return <Feedback error={query.error} onRetry={query.reload} />
  if (!query.data) return null
  if (empty && !query.data.length) return <Empty title={empty} />
  return children(query.data)
}

export function Table({ headings, children }) {
  return <div className="table-scroll"><table className="table app-table">
    <thead><tr>{headings.map((heading) => <th key={heading}>{heading}</th>)}</tr></thead><tbody>{children}</tbody>
  </table></div>
}

export function Pagination({ pagination, onPage }) {
  const { page, pageSize, total } = pagination
  const pages = Math.max(1, Math.ceil(total / pageSize))
  return <div className="pagination">
    <span>{total ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}` : '0 results'}</span>
    <div className="flex items-center gap-2">
      <button type="button" className="btn btn-sm" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={17} /></button>
      <span>{page} / {pages}</span>
      <button type="button" className="btn btn-sm" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight size={17} /></button>
    </div>
  </div>
}

export function Modal({ title, onClose, children }) {
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={dialog} className="modal" aria-label={title} onCancel={(event) => { event.preventDefault(); onClose() }}>
    <div className="modal-box app-modal">
      <div className="panel-heading"><h2>{title}</h2><button type="button" className="btn btn-sm btn-ghost btn-square" aria-label="Close dialog" onClick={onClose}><X size={18} /></button></div>
      <div className="modal-body">{children}</div>
    </div>
  </dialog>
}
