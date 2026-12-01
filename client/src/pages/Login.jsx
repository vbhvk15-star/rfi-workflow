import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react'
import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useAction, useSession } from '../api/session.jsx'
import { Brand } from '../components/Layout.jsx'
import { Feedback, Field } from '../components/ui.jsx'

export default function Login() {
  const { user, login } = useSession()
  const [visible, setVisible] = useState(false)
  const action = useAction()
  if (user) return <Navigate to="/dashboard" replace />
  const submit = (event) => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    void action.run(() => login({ email: fields.get('email').trim(), password: fields.get('password') }))
  }
  return <main className="login-layout">
    <div className="login-side">
      <Brand />
      <form className="login-form" onSubmit={submit}>
        <div><h1>Sign in</h1><p>Access your construction project workspace.</p></div>
        <Feedback error={action.error} />
        <Field label="Email address"><span className="login-input"><Mail size={18} /><input className="input" name="email" type="email" autoComplete="username" placeholder="you@example.com" required /></span></Field>
        <Field label="Password"><span className="login-input"><LockKeyhole size={18} /><input className="input" name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" required />
          <button type="button" className="password-toggle" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button>
        </span></Field>
        <button className="btn btn-primary w-full" disabled={action.busy}>{action.busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={17} /></button>
      </form>
    </div>
    <div className="login-cover">
      <div><h2>Road construction oversight</h2><p>Track inspections, approvals and layer-wise progress across your packages.</p></div>
    </div>
  </main>
}
