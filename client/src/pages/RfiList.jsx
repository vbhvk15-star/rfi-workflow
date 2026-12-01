import { FilePlus2, Search, X } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { useApi, useSession } from '../api/session.jsx'
import { PackageSelect } from '../components/PackageSelect.jsx'
import { DataView, Empty, Field, Feedback, PageHeading, Pagination, Panel, Status, Table } from '../components/ui.jsx'
import { dateTime, lengthOf, number, span, statuses } from '../format.js'

const states = ['DRAFT', 'SUBMITTED', 'SCHEDULED', 'INSPECTED', 'APPROVED', 'REJECTED', 'PARTLY_APPROVED']

export default function RfiList() {
  const { user } = useSession()
  const canCreate = user.role === 'CONTRACTOR'
  const [params, setParams] = useSearchParams()
  const packageId = params.get('packageId') ?? ''
  const layerId = params.get('layerId') ?? ''
  const state = params.get('state') ?? ''
  const search = params.get('search') ?? ''
  const packages = useApi('/packages', true)
  const packageQuery = useApi(packageId ? `/packages/${packageId}` : null)
  const queryParams = new URLSearchParams()
  for (const key of ['packageId', 'layerId', 'state', 'search', 'page', 'needsCorrection', 'overdue']) {
    if (params.get(key)) queryParams.set(key, params.get(key))
  }
  queryParams.set('pageSize', '12')
  const rfis = useApi(`/rfis?${queryParams}`)

  function setFilters(changes) {
    const next = new URLSearchParams(params)
    next.delete('page')
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setParams(next)
  }

  return <>
    <PageHeading title="RFI register" description="Find and manage requests for inspection across your packages.">
      {canCreate && <Link className="btn btn-primary" to="/rfis/new"><FilePlus2 size={17} /> Create RFI</Link>}
    </PageHeading>
    <Panel>
      <form className="filter-bar" onSubmit={(event) => {
        event.preventDefault()
        setFilters({ search: new FormData(event.currentTarget).get('search').trim() })
      }}>
        <Field label="RFI number">
          <span className="input search-field"><Search size={16} /><input key={search} type="search" name="search" defaultValue={search} placeholder="Search RFI number" maxLength={120} /><button className="search-submit" type="submit" aria-label="Apply RFI search">Search</button></span>
        </Field>
        <PackageSelect packages={packages.data ?? []} value={packageId} onChange={(value) => setFilters({ packageId: value, layerId: '' })} allowAll disabled={packages.loading} />
        <Field label="Construction layer"><select className="select" value={layerId} onChange={(event) => setFilters({ layerId: event.target.value })} disabled={!packageId || packageQuery.loading}>
          <option value="">All layers</option>{packageQuery.data?.layers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></Field>
        <Field label="Status"><select className="select" value={state} onChange={(event) => setFilters({ state: event.target.value })}>
          <option value="">All statuses</option>{states.map((key) => <option key={key} value={key}>{statuses[key]}</option>)}
        </select></Field>
      </form>
      {(params.has('needsCorrection') || params.has('overdue')) && <div className="filter-chip">
        <button type="button" className="btn btn-sm" onClick={() => setFilters({ needsCorrection: '', overdue: '' })}>
          {params.has('needsCorrection') ? 'Requires correction' : 'Overdue inspections'} <X size={15} />
        </button>
      </div>}
      <Feedback error={packages.error ?? packageQuery.error} />
      <DataView query={rfis}>{({ items, pagination }) => <>
        {items.length ? <Table headings={['RFI number', 'Package', 'Layer', 'Chainage', 'Length', 'Status', 'Submitted', 'Scheduled', 'Revision', 'Action']}>
          {items.map((row) => <tr key={row.id}>
            <td className="nowrap mono"><Link className="text-link" to={`/rfis/${row.id}`}>{row.number}</Link></td>
            <td>{row.packageCode}</td><td>{row.layerCode}</td><td className="mono nowrap">{row.ranges.map((range) => <div key={range.id}>{span(range)}</div>)}</td>
            <td className="nowrap">{number(lengthOf(row.ranges))} m</td><td><Status value={row.state} /></td>
            <td>{dateTime(row.submittedAt)}</td><td>{dateTime(row.scheduledFor)}</td><td>{row.revisionNo ? `R${row.revisionNo}` : 'Original'}</td>
            <td className="nowrap">
              {canCreate && row.state === 'DRAFT' ? <Link className="btn btn-sm" to={`/rfis/${row.id}/edit`}>Edit</Link>
                : <Link className="btn btn-sm" to={`/rfis/${row.id}`}>
                  {user.role === 'ENGINEER' && ['SUBMITTED', 'SCHEDULED', 'INSPECTED'].includes(row.state) ? 'Review'
                    : canCreate && row.state === 'REJECTED' ? 'Correction' : 'View'}
                </Link>}
            </td>
          </tr>)}
        </Table> : <Empty title="No matching RFIs" description="Change the filters or search for a different RFI number." />}
        <Pagination pagination={pagination} onPage={(page) => setFilters({ page })} />
      </>}</DataView>
    </Panel>
  </>
}
