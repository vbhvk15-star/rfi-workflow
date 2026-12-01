import { useState } from 'react'
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useApi } from '../api/session.jsx'
import ChainageStrip from '../components/ChainageStrip.jsx'
import { PackageWorkspace } from '../components/PackageSelect.jsx'
import { DataView, Field, Panel, Table } from '../components/ui.jsx'
import { dateTime, km, number } from '../format.js'

const monthAxis = (date) => new Intl.DateTimeFormat('en-IN', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(date))

function PackageProgress({ pkg }) {
  const summary = useApi(`/packages/${pkg.id}/progress`)
  const strip = useApi(`/packages/${pkg.id}/strip`)
  const [layerId, setLayerId] = useState('')
  return <>
    <Panel title="Layer completion"><DataView query={summary}>{({ layers, asOf }) => <>
      <Table headings={['Construction layer', 'Approved length', 'Remaining length', 'Completion', 'Days behind']}>
        {layers.map((layer) => <tr key={layer.id}><td><strong>{layer.name}</strong></td><td>{km(layer.approvedKm)}</td><td>{km(layer.remainingKm)}</td>
          <td><div className="inline-progress"><progress aria-label={`${layer.name} completion`} className="progress progress-primary" value={layer.completionPercent} max={100} /><span>{number(layer.completionPercent, 1)}%</span></div></td>
          <td>{layer.daysBehind === null ? 'No plan' : layer.daysBehind === 0 ? '0 days' : `${layer.daysBehind} days`}</td>
        </tr>)}
      </Table><div className="table-note">As of {dateTime(asOf)} IST</div>
    </>}</DataView></Panel>
    <Panel title="Cumulative planned vs actual">
      <DataView query={summary}>{({ layers }) => {
        const layer = layers.find(({ id }) => id === layerId) ?? layers[0]
        return layer && <div className="panel-body content-stack">
          <div className="chart-control"><Field label="Chart layer"><select className="select" value={layer.id} onChange={(event) => setLayerId(event.target.value)}>
            {layers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></Field></div>
          <div className="chart-frame" aria-label={`Cumulative kilometres for ${layer.name}`}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <LineChart data={layer.series} margin={{ left: 0, right: 20, top: 14, bottom: 4 }}>
                <CartesianGrid vertical={false} stroke="#e3eaf4" strokeDasharray="4 4" />
                <XAxis dataKey="date" tickFormatter={monthAxis} tick={{ fill: '#52647d', fontSize: 11 }} minTickGap={24} />
                <YAxis width={53} tickFormatter={(value) => `${value} km`} tick={{ fill: '#52647d', fontSize: 11 }} />
                <Tooltip formatter={(value) => km(value)} />
                <Legend />
                <Line name="Planned" dataKey="plannedKm" type="linear" stroke="#6481b5" strokeDasharray="6 4" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                <Line name="Actual" dataKey="actualKm" type="linear" stroke="#235bd6" strokeWidth={3} dot={{ r: 4 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      }}</DataView>
    </Panel>
    <DataView query={strip}>{(data) => <ChainageStrip strip={data} />}</DataView>
  </>
}

export default function Progress() {
  return <PackageWorkspace title="Progress monitoring" description="Approved coverage and cumulative progress by construction layer.">
    {(pkg) => <PackageProgress key={pkg.id} pkg={pkg} />}
  </PackageWorkspace>
}
