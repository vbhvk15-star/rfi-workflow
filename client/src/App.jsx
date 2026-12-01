import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Layout, reportingRoles, rfiRoles, RoleGate } from './components/Layout.jsx'
import Dashboard from './pages/Dashboard.jsx'
import Login from './pages/Login.jsx'
import Monitoring from './pages/Monitoring.jsx'
import Packages from './pages/Packages.jsx'
import Plans from './pages/Plans.jsx'
import RfiDetail from './pages/RfiDetail.jsx'
import RfiEditor from './pages/RfiEditor.jsx'
import RfiList from './pages/RfiList.jsx'
import Users from './pages/Users.jsx'

const Progress = lazy(() => import('./pages/Progress.jsx'))

export default function App() {
  return <Suspense fallback={<div className="empty" role="status"><span className="loading loading-spinner" /> Loading page…</div>}>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Layout />}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route element={<RoleGate allowed={rfiRoles} />}>
          <Route path="/rfis" element={<RfiList />} />
          <Route path="/rfis/:id" element={<RfiDetail />} />
        </Route>
        <Route element={<RoleGate allowed={['CONTRACTOR']} />}>
          <Route path="/rfis/new" element={<RfiEditor />} />
          <Route path="/rfis/:id/edit" element={<RfiEditor />} />
        </Route>
        <Route element={<RoleGate allowed={reportingRoles} />}>
          <Route path="/progress" element={<Progress />} />
          <Route path="/monitoring" element={<Monitoring />} />
        </Route>
        <Route element={<RoleGate allowed={['PROJECT_MANAGER']} />}>
          <Route path="/plans" element={<Plans />} />
        </Route>
        <Route element={<RoleGate allowed={['ADMIN']} />}>
          <Route path="/admin/users" element={<Users />} />
          <Route path="/admin/packages" element={<Packages />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  </Suspense>
}
