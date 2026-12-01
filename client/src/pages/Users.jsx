import { Pencil, UserPlus, UsersRound } from 'lucide-react'
import { useState } from 'react'
import { useAction, useApi, useSession } from '../api/session.jsx'
import { DataView, Empty, Feedback, Field, Modal, PageHeading, Pagination, Panel, Table } from '../components/ui.jsx'
import { roles } from '../format.js'

function UserForm({ user, onSave, error, busy, close }) {
  const [role, setRole] = useState(user?.role ?? 'CONTRACTOR')
  function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const body = { name: form.get('name').trim(), email: form.get('email').trim(), role }
    if (form.get('password')) body.password = form.get('password')
    if (user) body.active = form.get('active') === 'on'
    onSave(body)
  }
  return <form className="content-stack" onSubmit={submit}>
    <Feedback error={error} />
    <Field label="User name"><input className="input" name="name" required maxLength={120} defaultValue={user?.name} /></Field>
    <Field label="Email address"><input className="input" name="email" type="email" required defaultValue={user?.email} /></Field>
    <Field label="Role"><select className="select" value={role} onChange={(event) => setRole(event.target.value)}>
      {Object.entries(roles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></Field>
    {user && role !== user.role && <p className="muted">Changing the role clears the current package assignments.</p>}
    <Field label={user ? 'New password (optional)' : 'Password'} hint="Use at least 12 characters."><input className="input" name="password" type="password" minLength={12} maxLength={1024} required={!user} autoComplete="new-password" /></Field>
    {user && <label className="check-row"><input className="checkbox checkbox-sm" name="active" type="checkbox" defaultChecked={user.active} /> Active account</label>}
    <div className="form-actions"><button className="btn" type="button" onClick={close}>Cancel</button>
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : user ? 'Save changes' : 'Create user'}</button></div>
  </form>
}

function AssignForm({ user, packages, onSave, error, busy, close }) {
  const [selected, setSelected] = useState(new Set(user.packageIds))
  return <form className="content-stack" onSubmit={(event) => { event.preventDefault(); onSave({ packageIds: [...selected] }) }}>
    <Feedback error={error} />
    {packages.length ? <div className="check-list">{packages.map(({ id, name, code }) => <label className="check-row" key={id}>
      <input className="checkbox checkbox-sm" type="checkbox" checked={selected.has(id)} onChange={(event) => {
        const next = new Set(selected)
        if (event.target.checked) next.add(id)
        else next.delete(id)
        setSelected(next)
      }} /><strong>{code}</strong><span>{name}</span>
    </label>)}</div> : <Empty title="No packages available" />}
    <div className="form-actions"><button type="button" className="btn" onClick={close}>Cancel</button>
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save assignments'}</button></div>
  </form>
}

export default function Users() {
  const { api } = useSession()
  const [page, setPage] = useState(1)
  const [modal, setModal] = useState(null)
  const [success, setSuccess] = useState('')
  const users = useApi(`/users?page=${page}&pageSize=12`)
  const packages = useApi('/packages', true)
  const action = useAction()
  const packageNames = new Map(packages.data?.map(({ id, code }) => [id, code]))
  function open(mode, user = null) { action.reset(); setSuccess(''); setModal({ mode, user }) }
  const close = () => { if (!action.busy) setModal(null) }
  async function save(body) {
    const assign = modal.mode === 'assign'
    const path = modal.user ? `/users/${modal.user.id}${assign ? '/packages' : ''}` : '/users'
    const result = await action.run(() => api(path, { method: assign ? 'PUT' : modal.user ? 'PATCH' : 'POST', body }))
    if (!result) return
    setSuccess(assign ? 'Package assignments saved.' : modal.user ? 'User updated.' : 'User created.')
    setModal(null)
    users.reload()
  }
  return <>
    <PageHeading title="User management" description="Manage project accounts, roles and package access.">
      <button className="btn btn-primary" type="button" onClick={() => open('create')}><UserPlus size={18} /> Create user</button>
    </PageHeading>
    <Feedback success={success} error={packages.error} onRetry={packages.error ? packages.reload : null} />
    <Panel title="Project users">
      <DataView query={users}>{({ items, pagination }) => <>
        {items.length ? <Table headings={['User name', 'Email', 'Role', 'Assigned packages', 'Account', 'Actions']}>
          {items.map((user) => <tr key={user.id}><td><strong>{user.name}</strong></td><td>{user.email}</td><td>{roles[user.role]}</td>
            <td>{user.role === 'ADMIN' ? 'All packages' : user.packageIds.length ? user.packageIds.map((id) => packageNames.get(id) ?? (packages.loading ? '…' : id)).join(', ') : '—'}</td>
            <td><span className={`rfi-status ${user.active ? 'status-approved' : 'status-draft'}`}>{user.active ? 'Active' : 'Inactive'}</span></td>
            <td><div className="flex flex-wrap gap-2"><button className="btn btn-sm" type="button" aria-label={`Edit ${user.name}`} onClick={() => open('edit', user)}><Pencil size={14} /> Edit</button>
              {user.role !== 'ADMIN' && <button className="btn btn-sm" type="button" aria-label={`Assign packages to ${user.name}`} disabled={!packages.data} onClick={() => open('assign', user)}><UsersRound size={14} /> Assign packages</button>}</div></td>
          </tr>)}
        </Table> : <Empty title="No users found" />}
        <Pagination pagination={pagination} onPage={setPage} />
      </>}</DataView>
    </Panel>
    {modal && <Modal title={modal.mode === 'assign' ? `Packages for ${modal.user.name}` : modal.user ? 'Edit user' : 'Create user'} onClose={close}>
      {modal.mode === 'assign' ? <AssignForm user={modal.user} packages={packages.data} onSave={save} error={action.error} busy={action.busy} close={close} />
        : <UserForm user={modal.user} onSave={save} error={action.error} busy={action.busy} close={close} />}
    </Modal>}
  </>
}
