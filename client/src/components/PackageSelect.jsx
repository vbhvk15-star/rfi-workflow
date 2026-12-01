import { useSearchParams } from 'react-router-dom'
import { useApi } from '../api/session.jsx'
import { DataView, Empty, Field } from './ui.jsx'

export function PackageSelect({ packages, value, onChange, allowAll = false, disabled = false }) {
  return <Field label="Package"><select className="select select-bordered" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
    {allowAll && <option value="">All packages</option>}
    {!allowAll && !value && <option value="">Select a package</option>}
    {packages.map(({ id, code, name }) => <option key={id} value={id}>{code} · {name}</option>)}
  </select></Field>
}

export function PackageWorkspace({ title, description, children }) {
  const query = useApi('/packages', true)
  const [params, setParams] = useSearchParams()
  return <DataView query={query}>{(packages) => {
    const selected = packages.find(({ id }) => id === params.get('packageId')) ?? packages[0]
    return <>
      <div className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>
        {selected && <PackageSelect packages={packages} value={selected.id} onChange={(id) => setParams({ packageId: id })} />}
      </div>
      {selected ? children(selected) : <Empty title="No assigned packages" description="An admin can assign a package to your account." />}
    </>
  }}</DataView>
}
