import { BarChart3, ClipboardList, FileSpreadsheet, HardHat, LayoutGrid, LogOut, Menu, Route, Users, X, Radar } from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom'
import { useSession } from '../api/session.jsx'
import { roles } from '../format.js'
import { Empty } from './ui.jsx'

const all = Object.keys(roles)
export const rfiRoles = ['CONTRACTOR', 'ENGINEER', 'PROJECT_MANAGER']
export const reportingRoles = ['ENGINEER', 'PROJECT_MANAGER']
const links = [
  { to: '/dashboard', name: 'Dashboard', icon: LayoutGrid, allowed: all },
  { to: '/rfis', name: 'RFI register', icon: ClipboardList, allowed: rfiRoles },
  { to: '/progress', name: 'Progress monitoring', icon: BarChart3, allowed: reportingRoles },
  { to: '/plans', name: 'Monthly plans', icon: FileSpreadsheet, allowed: ['PROJECT_MANAGER'] },
  { to: '/monitoring', name: 'Construction monitoring', icon: Radar, allowed: reportingRoles },
  { to: '/admin/users', name: 'User management', icon: Users, allowed: ['ADMIN'] },
  { to: '/admin/packages', name: 'Packages & layers', icon: Route, allowed: ['ADMIN'] },
]

export function Brand() {
  return <Link className="brand" to="/dashboard" aria-label="Rodic RFI dashboard">
    <span className="brand-mark"><Route size={22} strokeWidth={2.4} /></span>
    <span>Rodic <strong>RFI</strong><small>Construction management</small></span>
  </Link>
}

export function Layout() {
  const { user, logout } = useSession()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  if (!user) return <Navigate to="/login" replace />
  const current = links.find(({ to }) => pathname === to || pathname.startsWith(`${to}/`))
  const initials = user.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
  return <div className="app-shell">
    <a className="skip-link" href="#main-content">Skip to content</a>
    {open && <button className="sidebar-shade" type="button" aria-label="Close navigation" onClick={() => setOpen(false)} />}
    <aside className={`sidebar ${open ? 'sidebar-open' : ''}`}>
      <div className="sidebar-brand"><Brand /><button className="btn btn-square btn-sm btn-ghost mobile-close" type="button" aria-label="Close menu" onClick={() => setOpen(false)}><X size={20} /></button></div>
      <nav aria-label="Main navigation">
        {links.filter(({ allowed }) => allowed.includes(user.role)).map(({ to, name, icon: Icon }) =>
          <NavLink to={to} key={to} className="sidebar-link" onClick={() => setOpen(false)}><Icon size={19} /><span>{name}</span></NavLink>,
        )}
      </nav>
      <div className="sidebar-footer"><HardHat size={17} /><span>{roles[user.role]}</span></div>
    </aside>
    <div className="app-workspace">
      <header className="topbar">
        <div className="topbar-location">
          <button className="btn btn-sm btn-square mobile-menu" type="button" aria-label="Open navigation" aria-expanded={open} onClick={() => setOpen(true)}><Menu size={20} /></button>
          <span className="topbar-section">Workspace</span><span className="topbar-slash">/</span><strong>{current?.name ?? 'Dashboard'}</strong>
        </div>
        <div className="topbar-user">
          <span className="avatar-initials">{initials}</span>
          <span className="account-name"><strong>{user.name}</strong><small>{roles[user.role]}</small></span>
          <button className="btn btn-sm sign-out" type="button" onClick={logout} aria-label="Sign out"><LogOut size={16} /><span>Sign out</span></button>
        </div>
      </header>
      <main id="main-content" className="workspace-content"><Outlet /></main>
    </div>
  </div>
}

export function RoleGate({ allowed }) {
  const { user } = useSession()
  return allowed.includes(user.role)
    ? <Outlet />
    : <Empty title="Access restricted" description="This page is unavailable for your role." />
}
