import { ArrowLeft, CalendarClock, Check, ClipboardCheck, Pencil, Split, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAction, useApi, useSession } from '../api/session.jsx'
import { DataView, Empty, Feedback, Field, Modal, PageHeading, Panel, Status, Table } from '../components/ui.jsx'
import { dateTime, lengthOf, number, span, statuses, validateRange } from '../format.js'

const actionTitles = {
  schedule: 'Schedule inspection', inspect: 'Record inspection', approve: 'Approve full range',
  reject: 'Reject full range', partial: 'Partial approval', submit: 'Submit for inspection',
}

function ActionForm({ mode, row, error, busy, onClose, onSubmit }) {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const portion = validateRange(from, to)
  const containing = portion && row.ranges.find(({ fromM, toM }) => portion.fromM >= fromM && portion.toM <= toM)
  const valid = containing && portion.toM - portion.fromM < lengthOf(row.ranges)
  const rejected = valid ? row.ranges.flatMap((range) => range.id === containing.id
    ? [{ fromM: range.fromM, toM: portion.fromM }, { fromM: portion.toM, toM: range.toM }].filter(({ fromM, toM }) => toM > fromM)
    : [range]) : []
  function confirm(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const reason = fields.get('reason')?.trim()
    const notes = fields.get('notes')?.trim()
    if ((mode === 'reject' || mode === 'partial') && !reason || mode === 'inspect' && !notes) return
    if (mode === 'schedule') onSubmit('schedule', { scheduledFor: new Date(`${fields.get('scheduledFor')}:00+05:30`).toISOString() })
    if (mode === 'inspect') onSubmit('inspect', { notes })
    if (mode === 'submit') onSubmit('submit', {})
    if (mode === 'approve') onSubmit('decision', { outcome: 'APPROVED' })
    if (mode === 'reject') onSubmit('decision', { outcome: 'REJECTED', reason })
    if (mode === 'partial' && valid) onSubmit('decision', { outcome: 'PARTLY_APPROVED', reason, approvedRange: portion })
  }
  return <Modal title={actionTitles[mode]} onClose={onClose}>
    <form onSubmit={confirm} className="content-stack">
      <Feedback error={error} />
      {mode === 'schedule' && <Field label="Inspection date and time (IST)"><input className="input" type="datetime-local" name="scheduledFor" required /></Field>}
      {mode === 'inspect' && <Field label="Inspection remarks"><textarea className="textarea" name="notes" rows="4" required maxLength={4000} /></Field>}
      {mode === 'approve' && <p>Approve all {number(lengthOf(row.ranges))} m in {row.number}?</p>}
      {mode === 'submit' && <p>Submit {row.number} for engineering inspection?</p>}
      {mode === 'partial' && <>
        <div className="form-grid">
          <Field label="Approved start chainage"><input className="input mono" value={from} onChange={(event) => setFrom(event.target.value)} required maxLength={12} /></Field>
          <Field label="Approved end chainage"><input className="input mono" value={to} onChange={(event) => setTo(event.target.value)} required maxLength={12} /></Field>
        </div>
        {from && to && !valid && <p className="text-error" role="alert">Choose a range inside one requested stretch and leave a rejected remainder.</p>}
        {valid && <div className="decision-preview">
          <div><Status value="APPROVED" /><span className="mono">{span(portion)} · {number(portion.toM - portion.fromM)} m</span></div>
          {rejected.map((range) => <div key={range.fromM}><Status value="REJECTED" /><span className="mono">{span(range)} · {number(range.toM - range.fromM)} m</span></div>)}
        </div>}
      </>}
      {(mode === 'reject' || mode === 'partial') && <Field label="Rejection reason"><textarea className="textarea" name="reason" rows="3" maxLength={4000} required /></Field>}
      <div className="form-actions">
        <button className="btn" type="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || (mode === 'partial' && !valid)}>{busy ? 'Working…' : mode === 'partial' ? 'Confirm partial approval' : actionTitles[mode]}</button>
      </div>
    </form>
  </Modal>
}

function Details({ row, reload }) {
  const { user, api } = useSession()
  const navigate = useNavigate()
  const location = useLocation()
  const action = useAction()
  const [mode, setMode] = useState('')
  const contractor = user.role === 'CONTRACTOR'
  const engineer = user.role === 'ENGINEER'
  const awaiting = row.state === 'INSPECTED' && engineer
  const successor = row.history.find(({ previousId }) => previousId === row.id)

  function open(name) { action.reset(); setMode(name) }
  function close() {
    if (action.busy) return
    setMode('')
    if (action.error?.code === 'RFI_CHANGED') reload()
    action.reset()
  }
  async function submit(name, values) {
    const response = await action.run(() => api(`/rfis/${row.id}/${name}`, { method: 'POST', body: { expectedVersion: row.version, ...values } }))
    if (!response) return
    if (response.correctionDraft) {
      navigate(location.pathname, { replace: true, state: { success: `Partial approval recorded. Correction ${response.correctionDraft.number} was created.` } })
    } else {
      const labels = { schedule: 'Inspection scheduled.', inspect: 'Inspection recorded.', submit: 'RFI submitted for inspection.', decision: 'Decision recorded.' }
      navigate(location.pathname, { replace: true, state: { success: labels[name] } })
    }
    setMode('')
    reload()
  }

  function correct() {
    if (successor) {
      navigate(`/rfis/${successor.id}${successor.state === 'DRAFT' ? '/edit' : ''}`)
      return
    }
    void action.run(async () => {
      try {
        const correction = await api(`/rfis/${row.id}/revisions`, { method: 'POST', body: { expectedVersion: row.version } })
        navigate(`/rfis/${correction.id}/edit`)
      } catch (error) {
        if (error.code === 'RFI_REVISION_EXISTS' && error.details?.revisionId) {
          navigate(`/rfis/${error.details.revisionId}`)
          return
        }
        throw error
      }
    })
  }
  const info = [
    ['Package', row.packageCode], ['Construction layer', row.layerCode], ['Requested length', `${number(lengthOf(row.ranges))} m`],
    ['Submitted (IST)', dateTime(row.submittedAt)], ['Inspection scheduled (IST)', dateTime(row.scheduledFor)],
    ['Inspected (IST)', dateTime(row.inspectedAt)], ['Decided (IST)', dateTime(row.decidedAt)],
  ]
  const decisionActions = [
    { key: 'approve', icon: Check, className: 'btn-primary' },
    { key: 'reject', icon: X, className: 'btn-error btn-outline' },
    { key: 'partial', icon: Split, className: '' },
  ]
  return <>
    <PageHeading title={row.number} description={row.revisionNo ? `Revision R${row.revisionNo}` : 'Original request'}>
      <Link className="btn btn-sm" to="/rfis"><ArrowLeft size={16} /> RFI register</Link>
      <Status value={row.state} />
    </PageHeading>
    <Feedback success={location.state?.success} error={mode ? null : action.error} />
    {(contractor && (['DRAFT', 'REJECTED'].includes(row.state) || row.state === 'PARTLY_APPROVED' && successor) || engineer && ['SUBMITTED', 'SCHEDULED', 'INSPECTED'].includes(row.state)) &&
      <Panel title="Available actions"><div className="panel-body flex flex-wrap gap-2">
        {contractor && row.state === 'DRAFT' && <><Link className="btn" to={`/rfis/${row.id}/edit`}><Pencil size={16} /> Edit draft</Link>
          <button className="btn btn-primary" type="button" onClick={() => open('submit')}><ClipboardCheck size={16} /> Submit for inspection</button></>}
        {contractor && (row.state === 'REJECTED' || row.state === 'PARTLY_APPROVED' && successor) && <button className="btn btn-primary" type="button" onClick={correct} disabled={action.busy}>{successor ? 'Open correction' : 'Correct and resubmit'}</button>}
        {engineer && row.state === 'SUBMITTED' && <button className="btn btn-primary" type="button" onClick={() => open('schedule')}><CalendarClock size={16} /> Schedule inspection</button>}
        {engineer && row.state === 'SCHEDULED' && <button className="btn btn-primary" type="button" onClick={() => open('inspect')}><ClipboardCheck size={16} /> Record inspection</button>}
        {awaiting && decisionActions.map(({ key, icon: Icon, className }) => <button key={key} className={`btn ${className}`} type="button" onClick={() => open(key)}><Icon size={16} /> {actionTitles[key]}</button>)}
      </div></Panel>}
    <Panel title="Request and inspection"><div className="panel-body content-stack">
      <dl className="record-grid">{info.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <dl className="record-grid"><div><dt>Work description</dt><dd><p>{row.description}</p></dd></div>
        <div><dt>Inspection remarks</dt><dd><p>{row.inspectionNotes ?? '—'}</p></dd></div>
        {row.rejectionReason && <div><dt>Rejection reason</dt><dd><p>{row.rejectionReason}</p></dd></div>}
      </dl>
    </div></Panel>
    <Panel title="Chainage and decision ranges"><Table headings={['Chainage', 'Length', 'Range status', 'Approved (IST)']}>
      {row.ranges.map((range) => <tr key={range.id}><td className="mono">{span(range)}</td><td>{number(range.toM - range.fromM)} m</td>
        <td><Status value={range.disposition} /></td><td>{dateTime(range.approvedAt)}</td></tr>)}
    </Table></Panel>
    <div className="two-columns">
      <Panel title="Revision history"><Table headings={['RFI', 'Status', 'Last update']}>
        {row.history.map((entry) => <tr key={entry.id}><td><Link className="text-link mono" to={`/rfis/${entry.id}`}>{entry.number}</Link></td>
          <td><Status value={entry.state} /></td><td>{dateTime(entry.updatedAt)}</td></tr>)}
      </Table></Panel>
      <Panel title="Audit history">{row.auditHistory.length ? <Table headings={['Action', 'State change', 'Time (IST)', 'Actor']}>
        {[...row.auditHistory].reverse().map((entry) => <tr key={entry.id}>
          <td>{entry.action.replaceAll('_', ' ').toLowerCase().replace(/^rfi\b/, 'RFI')}</td>
          <td>{[entry.before?.state, entry.after?.state].filter(Boolean).map((state) => statuses[state]).join(' → ') || '—'}</td>
          <td>{dateTime(entry.occurredAt)}</td><td className="mono" title={entry.actorId}>{entry.actorId.slice(0, 8)}</td>
        </tr>)}
      </Table> : <Empty title="No audit events" />}</Panel>
    </div>
    {mode && <ActionForm mode={mode} row={row} error={action.error} busy={action.busy} onClose={close} onSubmit={submit} />}
    {action.error?.code === 'RFI_CHANGED' && !mode && <button type="button" className="btn justify-self-start" onClick={reload}>Reload RFI</button>}
    {action.error?.code === 'RFI_CHANGED' && mode && <div className="sr-only" role="status">Close the dialog to reload this revision.</div>}
  </>
}

export default function RfiDetail() {
  const { id } = useParams()
  const query = useApi(`/rfis/${id}`)
  return <DataView query={query}>{(row) => <Details key={row.id} row={row} reload={query.reload} />}</DataView>
}
