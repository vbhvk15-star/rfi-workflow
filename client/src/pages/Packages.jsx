import { ArrowDown, ArrowUp, Pencil, Plus, Save } from 'lucide-react'
import { useState } from 'react'
import { useAction, useApi, useSession } from '../api/session.jsx'
import { DataView, Empty, Feedback, Field, Modal, PageHeading, Panel, Table } from '../components/ui.jsx'
import { chainage, km } from '../format.js'

function PackageForm({ pkg, error, busy, close, onSave }) {
  function submit(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name = data.get('name').trim()
    if (!name) return
    onSave(pkg ? { name } : { name, code: data.get('code').trim() })
  }
  return <form className="content-stack" onSubmit={submit}>
    <Feedback error={error} />
    <Field label="Package code"><input className="input mono" name="code" required maxLength={32} disabled={Boolean(pkg)} defaultValue={pkg?.code} placeholder="PKG-3" /></Field>
    <Field label="Package name"><input className="input" name="name" required maxLength={120} defaultValue={pkg?.name} /></Field>
    <p className="muted">Package chainage is 0+000 to 20+000 (20 km).</p>
    <div className="form-actions"><button type="button" className="btn" onClick={close}>Cancel</button>
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : pkg ? 'Save package' : 'Create package'}</button></div>
  </form>
}

function LayerConfiguration({ pkg, refresh }) {
  const { api } = useSession()
  const [draft, setDraft] = useState(null)
  const [curing, setCuring] = useState(null)
  const action = useAction()
  const layers = draft ?? pkg.layers

  function move(index, direction) {
    const updated = [...layers]
    const adjacent = index + direction
    updated[index] = layers[adjacent]
    updated[adjacent] = layers[index]
    setDraft(updated)
    action.reset()
  }
  async function saveOrder() {
    const updated = await action.run(() => api(`/packages/${pkg.id}/layers`, {
      method: 'PUT', body: { layers: layers.map(({ code, name }) => ({ code, name })) },
    }))
    if (updated) { setDraft(null); refresh('Layer order saved.') }
  }
  async function saveWait(event) {
    event.preventDefault()
    const value = Number(new FormData(event.currentTarget).get('waitHours'))
    const updated = await action.run(() => api(`/packages/${pkg.id}/layers/${curing.id}/curing-rule`, { method: 'PUT', body: { waitHours: value } }))
    if (updated) { setCuring(null); refresh('Curing time saved.') }
  }
  return <Panel title={`Layer sequence · ${pkg.code}`}>
    <Feedback error={curing ? null : action.error} />
    <Table headings={['Sequence', 'Construction layer', 'Curing wait', 'Order']}>
      {layers.map((layer, index) => <tr key={layer.id}><td>{index + 1}</td><td><strong>{layer.name}</strong><small>{layer.code}</small></td>
        <td>{layer.waitHours === null ? '—' : <div className="flex flex-wrap gap-2 items-center">{layer.waitHours} h
          <button className="btn btn-sm" type="button" disabled={Boolean(draft)} aria-label={`Edit curing time for ${layer.code}`} onClick={() => { action.reset(); setCuring(layer) }}>Edit</button></div>}</td>
        <td><div className="flex gap-1">
          <button className="btn btn-sm btn-square" type="button" aria-label={`Move ${layer.code} up`} disabled={index === 0 || action.busy} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
          <button className="btn btn-sm btn-square" type="button" aria-label={`Move ${layer.code} down`} disabled={index + 1 === layers.length || action.busy} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
        </div></td></tr>)}
    </Table>
    {draft && <div className="panel-body flex flex-wrap gap-2 justify-end">
      <button className="btn" type="button" disabled={action.busy} onClick={() => { setDraft(null); action.reset() }}>Discard order changes</button>
      <button className="btn btn-primary" type="button" onClick={saveOrder} disabled={action.busy}><Save size={16} /> Save layer order</button>
    </div>}
    {curing && <Modal title={`Curing time after ${curing.code}`} onClose={() => { if (!action.busy) { setCuring(null); action.reset() } }}>
      <form className="content-stack" onSubmit={saveWait}>
        <Feedback error={action.error} />
        <Field label="Curing wait (hours)"><input className="input" name="waitHours" type="number" min="0" step="1" max="2147483647" defaultValue={curing.waitHours} required /></Field>
        <div className="form-actions"><button className="btn btn-primary" disabled={action.busy}>Save curing time</button></div>
      </form>
    </Modal>}
  </Panel>
}

export default function Packages() {
  const { api } = useSession()
  const list = useApi('/packages', true)
  const [selection, setSelection] = useState('')
  const chosen = list.data?.find(({ id }) => id === selection) ?? list.data?.[0]
  const detail = useApi(chosen ? `/packages/${chosen.id}` : null)
  const [modal, setModal] = useState(null)
  const [success, setSuccess] = useState('')
  const action = useAction()
  const open = (pkg = null) => { setSuccess(''); action.reset(); setModal({ pkg }) }
  const close = () => { if (!action.busy) setModal(null) }
  async function save(body) {
    const { pkg } = modal
    const updated = await action.run(() => api(pkg ? `/packages/${pkg.id}` : '/packages', { method: pkg ? 'PATCH' : 'POST', body }))
    if (!updated) return
    setSelection(updated.id)
    setSuccess(pkg ? 'Package updated.' : 'Package created.')
    setModal(null)
    list.reload()
    detail.reload()
  }
  return <>
    <PageHeading title="Packages & layers" description="Configure package metadata, construction sequence and Variant A curing times.">
      <button className="btn btn-primary" type="button" onClick={() => open()}><Plus size={18} /> Create package</button>
    </PageHeading>
    <Feedback success={success} />
    <Panel title="Road packages"><DataView query={list}>{(packages) => packages.length
      ? <Table headings={['Code', 'Package name', 'Start chainage', 'End chainage', 'Length', 'Actions']}>
        {packages.map((pkg) => <tr key={pkg.id}><td className="mono"><strong>{pkg.code}</strong></td><td>{pkg.name}</td>
          <td className="mono">{chainage(0)}</td><td className="mono">{chainage(pkg.lengthM)}</td><td>{km(pkg.lengthM / 1000)}</td>
          <td><div className="flex flex-wrap gap-2"><button className="btn btn-sm" type="button" onClick={() => open(pkg)} aria-label={`Edit ${pkg.code}`}><Pencil size={14} /> Edit</button>
            <button className={`btn btn-sm ${chosen?.id === pkg.id ? 'btn-primary' : ''}`} type="button" aria-label={`Layers for ${pkg.code}`} aria-pressed={chosen?.id === pkg.id} onClick={() => { setSelection(pkg.id); setSuccess('') }}>Layers</button></div></td></tr>)}
      </Table> : <Empty title="No road packages yet" />}</DataView></Panel>
    <DataView query={detail}>{(pkg) => <LayerConfiguration key={pkg.id} pkg={pkg} refresh={(message) => { setSuccess(message); detail.reload() }} />}</DataView>
    {modal && <Modal title={modal.pkg ? 'Edit package' : 'Create package'} onClose={close}>
      <PackageForm pkg={modal.pkg} error={action.error} busy={action.busy} close={close} onSave={save} />
    </Modal>}
  </>
}
