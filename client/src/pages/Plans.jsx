import { Download, UploadCloud } from 'lucide-react'
import { useRef, useState } from 'react'
import sampleCsv from '../../../server/prisma/sample-monthly-plan.csv?url'
import { useAction, useApi, useSession } from '../api/session.jsx'
import { PackageWorkspace } from '../components/PackageSelect.jsx'
import { DataView, Empty, Feedback, Field, Panel, Table } from '../components/ui.jsx'
import { km, monthLabel } from '../format.js'

function PackagePlans({ pkg }) {
  const { api } = useSession()
  const plans = useApi(`/packages/${pkg.id}/plans`)
  const upload = useAction()
  const input = useRef(null)
  const [file, setFile] = useState(null)
  const [fileError, setFileError] = useState(null)

  async function submit(event) {
    event.preventDefault()
    if (!file || !plans.data) return
    if (file.size > 64 * 1024) { setFileError(new Error('Choose a CSV file no larger than 64 KB.')); return }
    const result = await upload.run(() => api(`/packages/${pkg.id}/plans/import?expectedPlanVersion=${plans.data.planVersion}`, {
      method: 'POST', contentType: 'text/csv', body: file,
    }), 'Monthly plan imported.')
    if (result) { setFile(null); input.current.value = ''; plans.reload() }
  }

  return <>
    <Panel title="Upload monthly plan" actions={<a className="btn btn-sm" href={sampleCsv} download="sample-monthly-plan.csv"><Download size={16} /> Sample CSV</a>}>
      <form className="panel-body content-stack" onSubmit={submit}>
        <p className="muted">Include <code>month,layerCode,targetKm</code>. An import replaces all targets for the months in the CSV.</p>
        <Feedback error={fileError ?? upload.error} success={upload.success} />
        {upload.error?.code === 'PLAN_CHANGED' && <button type="button" className="btn btn-sm justify-self-start" onClick={() => { upload.reset(); plans.reload() }}>Reload plan version</button>}
        <div className="upload-line"><Field label="CSV file"><input ref={input} className="file-input" type="file" accept=".csv,text/csv" onChange={(event) => {
          setFile(event.target.files[0] ?? null); setFileError(null); upload.reset()
        }} required /></Field>
          <button className="btn btn-primary" disabled={!file || !plans.data || upload.busy}><UploadCloud size={17} /> {upload.busy ? 'Uploading…' : 'Upload CSV'}</button>
        </div>
      </form>
    </Panel>
    <Panel title="Monthly targets">
      <DataView query={plans}>{({ months, planVersion }) => months.length ? <>
        <Table headings={['Month', 'Layer', 'Planned kilometres']}>
          {months.flatMap(({ month, targets }) => targets.map((target, index) => <tr key={`${month}-${target.layerId}`}>
            <td>{index === 0 ? monthLabel(month) : <span className="sr-only">{monthLabel(month)}</span>}</td>
            <td>{target.layerCode}</td><td>{km(target.targetKm)}</td>
          </tr>))}
        </Table><div className="table-note">Plan version {planVersion}</div>
      </> : <Empty title="No monthly targets" description="Upload a CSV to establish the plan for this package." />}</DataView>
    </Panel>
  </>
}

export default function Plans() {
  return <PackageWorkspace title="Monthly plans" description="Upload and review layer-wise targets for a road package.">
    {(pkg) => <PackagePlans key={pkg.id} pkg={pkg} />}
  </PackageWorkspace>
}
