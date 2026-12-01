import { AlertTriangle, ArrowRight, CalendarClock, CheckCircle2, ClipboardCheck, ClipboardList, Clock3, FilePlus2, HardHat, Layers3, Route, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useApi, useSession } from '../api/session.jsx'
import { PackageSelect } from '../components/PackageSelect.jsx'
import { DataView, Empty, Panel, Status, Table } from '../components/ui.jsx'
import { dateTime, km, number, span, statuses } from '../format.js'

function Metric({ title, value, icon: Icon, tone, to }) {
  const body = <><span className="metric-icon" data-tone={tone}><Icon size={17} /></span><div><strong>{value}</strong><p>{title}</p></div></>
  return to ? <Link className="metric metric-link" to={to}>{body}</Link> : <div className="metric">{body}</div>
}

function Recent({ inspection }) {
  const route = inspection ? '/rfis?sort=inspection&pageSize=6' : '/rfis?pageSize=6'
  const activity = useApi(route)
  return <Panel title={inspection ? 'Recent inspections' : 'Recent RFIs'}
    actions={<Link to="/rfis" className="text-link flex gap-1 items-center">Open register <ArrowRight size={15} /></Link>}>
    <DataView query={activity}>{({ items }) => items.length ? <Table headings={['RFI number', 'Layer', 'Chainage', 'Status', inspection ? 'Inspected at' : 'Updated']}>
      {items.map((row) => <tr key={row.id}>
        <td className="nowrap"><Link to={`/rfis/${row.id}`} className="text-link mono">{row.number}</Link></td>
        <td>{row.layerCode}</td><td className="mono nowrap">{row.ranges.map(span).join(', ')}</td>
        <td><Status value={row.state} /></td><td className="nowrap">{dateTime(inspection ? row.inspectedAt : row.updatedAt)}</td>
      </tr>)}
    </Table> : <Empty title={inspection ? 'No inspections recorded' : 'No RFIs yet'} />}</DataView>
  </Panel>
}

function PackageSummary({ dashboard }) {
  const [packageId, setPackageId] = useState('')
  const selected = dashboard.packages.find(({ id }) => id === packageId) ?? dashboard.packages[0]
  const progress = useApi(selected ? `/packages/${selected.id}/progress` : null)
  if (!selected) return <Panel><Empty title="No assigned packages" /></Panel>
  return <>
    <div className="page-heading"><div><h2 className="subsection">Package overview</h2><p>{selected.name}</p></div>
      <PackageSelect packages={dashboard.packages} value={selected.id} onChange={setPackageId} />
    </div>
    <div className="metrics-grid">
      <Metric title="Stuck stretches" value={selected.stuckStretchCount} icon={AlertTriangle} tone="amber" to={`/monitoring?packageId=${selected.id}`} />
      <Metric title="Overdue inspections" value={selected.overdueInspectionCount} icon={Clock3} tone="red" to={`/monitoring?packageId=${selected.id}`} />
    </div>
    <Panel title="Layer-wise progress" actions={<Link to={`/progress?packageId=${selected.id}`} className="text-link flex gap-1 items-center">Progress report <ArrowRight size={15} /></Link>}>
      <DataView query={progress}>{({ layers }) => <Table headings={['Layer', 'Approved', 'Planned to date', 'Completion', 'Days behind']}>
        {layers.map((layer) => {
          const point = layer.series.findLast(({ actualKm }) => actualKm !== null)
          return <tr key={layer.id}><td><strong>{layer.name}</strong></td><td>{km(layer.approvedKm)}</td><td>{km(point?.plannedKm ?? 0)}</td>
            <td><div className="inline-progress"><progress className="progress progress-primary" value={layer.completionPercent} max={100} /><span>{number(layer.completionPercent, 1)}%</span></div></td>
            <td>{layer.daysBehind === null ? 'No plan' : layer.daysBehind}</td></tr>
        })}
      </Table>}</DataView>
    </Panel>
  </>
}

function ContractorDashboard({ dashboard }) {
  const counts = dashboard.countsByState
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
  return <>
    <div className="metrics-grid">
      <Metric title="Total RFIs" value={total} icon={ClipboardList} to="/rfis" />
      <Metric title="Drafts" value={counts.DRAFT ?? 0} icon={FilePlus2} to="/rfis?state=DRAFT" />
      <Metric title="Submitted" value={counts.SUBMITTED ?? 0} icon={Clock3} tone="amber" to="/rfis?state=SUBMITTED" />
      <Metric title="Approved" value={counts.APPROVED ?? 0} icon={CheckCircle2} tone="green" to="/rfis?state=APPROVED" />
      <Metric title="Rejected" value={counts.REJECTED ?? 0} icon={AlertTriangle} tone="red" to="/rfis?state=REJECTED" />
    </div>
    <div className="dashboard-columns">
      <Recent />
      <div className="content-stack">
        <Panel title="Corrections"><div className="panel-body correction-summary">
          <span className="metric-icon" data-tone="amber"><AlertTriangle size={17} /></span>
          <div><strong>{dashboard.requiresCorrectionCount}</strong><p>RFIs requiring correction</p></div>
          <Link to="/rfis?needsCorrection=true" className="btn btn-sm">View RFIs<ArrowRight size={15} /></Link>
        </div></Panel>
        <Panel title="RFI status"><div className="panel-body status-breakdown">
          {Object.entries(statuses).filter(([key]) => !['RESERVED', 'UNDER_INSPECTION', 'NOT_STARTED'].includes(key)).map(([key, label]) =>
            <div key={key}><span>{label}</span><progress aria-label={label} className="progress progress-primary" max={Math.max(1, total)} value={counts[key] ?? 0} /><strong>{counts[key] ?? 0}</strong></div>,
          )}
        </div></Panel>
      </div>
    </div>
  </>
}

function EngineerDashboard({ dashboard }) {
  const { submittedCount, scheduledCount, overdueInspectionCount, awaitingDecisionCount } = dashboard.queue
  return <>
    <div className="metrics-grid">
      <Metric title="Pending inspections" value={submittedCount} icon={ClipboardList} to="/rfis?state=SUBMITTED" />
      <Metric title="Scheduled inspections" value={scheduledCount} icon={CalendarClock} to="/rfis?state=SCHEDULED" />
      <Metric title="Overdue inspections" value={overdueInspectionCount} icon={AlertTriangle} tone="red" to="/rfis?overdue=true" />
      <Metric title="Awaiting decisions" value={awaitingDecisionCount} icon={ClipboardCheck} tone="amber" to="/rfis?state=INSPECTED" />
    </div>
    <Recent inspection />
  </>
}

function AdminDashboard({ dashboard }) {
  return <>
    <div className="metrics-grid">
      <Metric title="Total users" value={dashboard.users.reduce((sum, row) => sum + row.count, 0)} icon={Users} to="/admin/users" />
      <Metric title="Total packages" value={dashboard.packageCount} icon={Route} to="/admin/packages" />
      <Metric title="Construction layers" value={dashboard.layerCount} icon={Layers3} />
    </div>
    <div className="two-columns">
      <Panel title="User management"><div className="panel-body content-stack"><p className="muted">Create accounts and manage roles and package assignments.</p><Link className="btn btn-primary justify-self-start" to="/admin/users">Manage users <ArrowRight size={16} /></Link></div></Panel>
      <Panel title="Packages & layers"><div className="panel-body content-stack"><p className="muted">Manage road packages, layer order and curing times.</p><Link className="btn justify-self-start" to="/admin/packages">Manage packages <ArrowRight size={16} /></Link></div></Panel>
    </div>
  </>
}

const dashboards = { CONTRACTOR: ContractorDashboard, ENGINEER: EngineerDashboard, PROJECT_MANAGER: PackageSummary, ADMIN: AdminDashboard }

export default function Dashboard() {
  const query = useApi('/dashboard')
  const { user } = useSession()
  const Summary = dashboards[user.role]
  return <>
    <div className="hero-banner">
      <div>{query.data && <span className="snapshot"><HardHat size={15} /> {dateTime(query.data.asOf)} IST</span>}
        <h1>Dashboard</h1><p>{user.role === 'ADMIN' ? 'Project setup and access management' : 'Roadworks inspections and progress'}</p>
      </div>
      {user.role === 'CONTRACTOR' && <Link className="btn btn-primary" to="/rfis/new"><FilePlus2 size={18} /> Create RFI</Link>}
    </div>
    <DataView query={query}>{(dashboard) => <Summary dashboard={dashboard} />}</DataView>
  </>
}
