import { ClipboardCheck, Save } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAction, useApi, useSession } from '../api/session.jsx'
import { PackageSelect } from '../components/PackageSelect.jsx'
import { DataView, Empty, Feedback, Field, PageHeading, Panel } from '../components/ui.jsx'
import { chainage, lengthOf, number, span, validateRange } from '../format.js'

function Editor({ row, packages, reload }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { api } = useSession()
  const action = useAction()
  const [packageId, setPackageId] = useState(row?.packageId ?? packages[0]?.id ?? '')
  const [layerId, setLayerId] = useState(row?.layerId ?? '')
  const [from, setFrom] = useState(row ? chainage(row.ranges[0].fromM) : '')
  const [to, setTo] = useState(row ? chainage(row.ranges[0].toM) : '')
  const [description, setDescription] = useState(row?.description ?? '')
  const [attempted, setAttempted] = useState(false)
  const packageQuery = useApi(packageId ? `/packages/${packageId}` : null)
  const layers = packageQuery.data?.layers ?? []
  const correction = Boolean(row?.revisionNo)
  const valid = validateRange(from, to, packageQuery.data?.lengthM)
  const metres = correction ? lengthOf(row.ranges) : valid ? valid.toM - valid.fromM : null
  const selectedLayer = layerId || layers[0]?.id || ''

  function save(event) {
    event.preventDefault()
    setAttempted(true)
    if (!correction && !valid) return
    const submit = event.nativeEvent.submitter?.value === 'submit'
    void action.run(async () => {
      const body = { description: description.trim(), ...(correction ? {} : valid) }
      const saved = row
        ? await api(`/rfis/${row.id}`, { method: 'PATCH', body: { ...body, expectedVersion: row.version } })
        : await api('/rfis', { method: 'POST', body: { ...body, packageId, layerId: selectedLayer } })
      if (submit) {
        try {
          await api(`/rfis/${saved.id}/submit`, { method: 'POST', body: { expectedVersion: saved.version } })
        } catch (error) {
          navigate(`/rfis/${saved.id}/edit`, {
            replace: true, state: { submitError: { message: error.message, code: error.code, details: error.details }, draftSaved: true },
          })
          if (row) reload()
          return
        }
      }
      navigate(`/rfis/${saved.id}`, { replace: true, state: { success: submit ? 'RFI submitted for inspection.' : 'Draft saved.' } })
    })
  }

  if (!packages.length) return <Empty title="No assigned packages" description="An admin must assign a package before you can create an RFI." />
  return <>
    <PageHeading title={row ? (correction ? 'Correct RFI' : 'Edit RFI draft') : 'Create RFI'}
      description={row ? row.number : 'Record the construction layer and chainage to inspect.'}>
      <Link className="btn" to={row ? `/rfis/${row.id}` : '/rfis'}>Back</Link>
    </PageHeading>
    <Panel title="Request details" className="editor-panel">
      <form className="panel-body content-stack" onSubmit={save}>
        <Feedback error={packageQuery.error} onRetry={packageQuery.error ? packageQuery.reload : null} />
        {location.state?.draftSaved && <Feedback success="Draft saved. Resolve the submission error before trying again." />}
        <Feedback error={action.error ?? location.state?.submitError} />
        {action.error?.code === 'RFI_CHANGED' && <button type="button" className="btn btn-sm justify-self-start" onClick={() => navigate(`/rfis/${row.id}`, { replace: true })}>Open latest revision</button>}
        <div className="form-grid">
          <PackageSelect packages={packages} value={packageId} disabled={Boolean(row)} onChange={(id) => { setPackageId(id); setLayerId('') }} />
          <Field label="Construction layer"><select className="select" required value={selectedLayer} disabled={Boolean(row) || packageQuery.loading} onChange={(event) => setLayerId(event.target.value)}>
            {layers.length ? layers.map(({ id, name, code }) => <option key={id} value={id}>{name} ({code})</option>)
              : <option value="">{packageQuery.loading ? 'Loading layers…' : 'Select a layer'}</option>}
          </select></Field>
          {correction ? <div className="wide">
            <p className="subsection mb-2">Rejected chainage to correct</p>
            <ul className="range-list">{row.ranges.map((range) => <li key={range.id} className="mono">{span(range)}</li>)}</ul>
          </div> : <>
            <Field label="Chainage start" hint="Use km+m or integer metres."><input className="input mono" value={from} onChange={(event) => setFrom(event.target.value)} placeholder="10+000" maxLength={12} required /></Field>
            <Field label="Chainage end"><input className="input mono" value={to} onChange={(event) => setTo(event.target.value)} placeholder="10+500" maxLength={12} required /></Field>
          </>}
          <div className="wide length-preview"><span>Requested length</span><strong>{metres === null ? '—' : `${number(metres)} m`}</strong></div>
          {!correction && (attempted || Boolean(from && to)) && !valid && <p className="wide text-error" role="alert">Enter a valid increasing range within 0+000 to {chainage(packageQuery.data?.lengthM ?? 20000)}.</p>}
          <Field label="Description" className="wide"><textarea className="textarea" rows="4" required maxLength={4000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Describe the work ready for inspection" /></Field>
        </div>
        <div className="form-actions">
          <Link to={row ? `/rfis/${row.id}` : '/rfis'} className="btn btn-ghost">Cancel</Link>
          <button className="btn" type="submit" value="draft" disabled={action.busy || !selectedLayer || !description.trim()}><Save size={16} /> Save draft</button>
          <button className="btn btn-primary" type="submit" value="submit" disabled={action.busy || !selectedLayer || !description.trim()}><ClipboardCheck size={16} /> {action.busy ? 'Saving…' : 'Submit for inspection'}</button>
        </div>
      </form>
    </Panel>
  </>
}

export default function RfiEditor() {
  const { id } = useParams()
  const packages = useApi('/packages', true)
  const revision = useApi(id ? `/rfis/${id}` : null)
  return <DataView query={packages}>{(items) => id ? <DataView query={revision}>{(row) => row.state === 'DRAFT'
    ? <Editor key={row.id} row={row} packages={items} reload={revision.reload} />
    : <><PageHeading title="RFI draft unavailable" description="Only draft revisions can be edited." /><Link className="text-link" to={`/rfis/${row.id}`}>Open RFI details</Link></>
  }</DataView> : <Editor key="new" packages={items} />}</DataView>
}
