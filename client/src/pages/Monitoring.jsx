import { Link } from 'react-router-dom'
import { useApi } from '../api/session.jsx'
import { PackageWorkspace } from '../components/PackageSelect.jsx'
import { DataView, Empty, Panel, Status, Table } from '../components/ui.jsx'
import { dateTime, span } from '../format.js'

function PackageMonitoring({ pkg }) {
  const query = useApi(`/packages/${pkg.id}/monitoring`)
  return <DataView query={query}>{({ stuckStretches, overdueRfis, asOf }) => <>
    <Panel title={`Stuck stretches (${stuckStretches.length})`}>
      {stuckStretches.length ? <Table headings={['Package', 'Approved layer', 'Missing next layer', 'Chainage', 'Approved (IST)', 'Days since approval', 'RFI']}>
        {stuckStretches.map((row) => <tr key={`${row.approvedRfiId}-${row.layerId}-${row.fromM}`}>
          <td>{pkg.code}</td><td>{row.layerCode}</td><td>{row.nextLayerCode}</td><td className="mono nowrap">{span(row)}</td>
          <td>{dateTime(row.approvedAt)}</td><td>{Math.floor(row.ageHours / 24)} days</td>
          <td><Link className="text-link nowrap" to={`/rfis/${row.approvedRfiId}`}>Approved RFI</Link></td>
        </tr>)}
      </Table> : <Empty title="No stuck stretches" />}
    </Panel>
    <Panel title={`Overdue inspections (${overdueRfis.length})`}>
      {overdueRfis.length ? <Table headings={['RFI number', 'Package', 'Layer', 'Chainage', 'Submitted (IST)', 'Waiting duration', 'Status']}>
        {overdueRfis.map((row) => <tr key={row.id}>
          <td className="nowrap"><Link className="text-link mono" to={`/rfis/${row.id}`}>{row.number}</Link></td><td>{pkg.code}</td><td>{row.layerCode}</td>
          <td className="mono nowrap">{row.ranges.map((range) => <div key={range.fromM}>{span(range)}</div>)}</td>
          <td>{dateTime(row.submittedAt)}</td><td className="overdue-value">{row.waitingHours} h</td><td><Status value={row.state} /></td>
        </tr>)}
      </Table> : <Empty title="No overdue inspections" />}
      <div className="table-note">As of {dateTime(asOf)} IST</div>
    </Panel>
  </>}</DataView>
}

export default function Monitoring() {
  return <PackageWorkspace title="Construction monitoring" description="Review stretches waiting for the next layer and overdue inspections.">
    {(pkg) => <PackageMonitoring key={pkg.id} pkg={pkg} />}
  </PackageWorkspace>
}
