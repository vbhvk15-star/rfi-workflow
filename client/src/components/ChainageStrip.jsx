import { useState } from 'react'
import { Link } from 'react-router-dom'
import { chainage, span, statuses } from '../format.js'
import { Empty, Panel, Status } from './ui.jsx'

const colors = { APPROVED: '#309b69', UNDER_INSPECTION: '#edb849', REJECTED: '#d96a73', NOT_STARTED: '#d4dce8' }

export default function ChainageStrip({ strip }) {
  const [selected, setSelected] = useState(null)
  const left = 210
  const right = 965
  const stride = 40
  const height = 21 + strip.layers.length * stride + 40
  const x = (metres) => left + metres * (right - left) / strip.lengthM
  const ticks = Array.from({ length: 5 }, (_, index) => index * strip.lengthM / 4)
  return <Panel title="Chainage strip">
    <div className="panel-body">
      <div className="legend">{Object.entries(colors).map(([key, color]) => <span key={key}><i style={{ background: color }} />{statuses[key]}</span>)}</div>
      <div className="strip-scroll">
        <svg viewBox={`0 0 995 ${height}`} aria-label="Layer status by chainage">
          <title>Layer status by chainage</title>
          {ticks.map((metres) => <g key={metres}>
            <line x1={x(metres)} x2={x(metres)} y1="12" y2={height - 32} stroke="#d9e2f0" strokeDasharray="3 3" />
            <text x={x(metres)} y={height - 12} fill="#52647d" textAnchor="middle" fontSize="12">{chainage(metres)}</text>
          </g>)}
          {strip.layers.map((layer, index) => <g key={layer.id}>
            <text x="8" y={30 + index * stride} fill="#344764" fontSize="13" fontWeight="600">{layer.name}</text>
            {layer.segments.map((segment) => {
              const active = selected?.layerId === segment.layerId && selected?.fromM === segment.fromM && selected?.toM === segment.toM
              const label = `${layer.name} ${span(segment)} ${statuses[segment.status]}`
              return <rect key={segment.fromM} role="button" tabIndex="0" aria-label={label} aria-pressed={active}
                x={x(segment.fromM)} y={16 + index * stride} width={x(segment.toM) - x(segment.fromM)} height="22"
                fill={colors[segment.status]} stroke={active ? '#152a50' : 'white'} strokeWidth={active ? 2 : 0.5}
                onClick={() => setSelected({ ...segment, name: layer.name })}
                onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected({ ...segment, name: layer.name }) } }}>
                <title>{label}</title>
              </rect>
            })}
          </g>)}
        </svg>
      </div>
      {selected ? <div className="strip-detail">
        <div className="flex flex-wrap items-center gap-3"><strong>{selected.name}</strong><span className="mono">{span(selected)}</span><Status value={selected.status} /></div>
        {selected.rfis.length
          ? <ul>{selected.rfis.map((rfi) => <li key={rfi.id}><Link className="text-link mono" to={`/rfis/${rfi.id}`}>{rfi.number}</Link><Status value={rfi.state} /></li>)}</ul>
          : <Empty title="No RFIs on this stretch" />}
      </div> : <p className="muted">Select a stretch to view its RFIs.</p>}
    </div>
  </Panel>
}
