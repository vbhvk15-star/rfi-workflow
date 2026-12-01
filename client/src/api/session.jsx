import { createContext, useCallback, useContext, useEffect, useState } from 'react'

const Auth = createContext(null)

async function request(path, { token, method = 'GET', body, contentType, signal } = {}) {
  const headers = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = contentType ?? 'application/json'
  const response = await fetch(`/api/v1${path}`, {
    method, headers, signal, body: contentType ? body : JSON.stringify(body),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw Object.assign(new Error(data?.message ?? `Request failed (HTTP ${response.status})`), {
      status: response.status, code: data?.code, details: data?.details,
    })
  }
  if (data === null) throw new Error('The server returned an invalid response.')
  return data
}

export function SessionProvider({ children }) {
  const [session, setSession] = useState(null)
  const logout = useCallback(() => setSession(null), [])
  const login = useCallback(async (credentials) => {
    setSession(await request('/auth/login', { method: 'POST', body: credentials }))
  }, [])
  useEffect(() => {
    if (!session) return
    const timer = setTimeout(logout, Math.max(0, Date.parse(session.expiresAt) - Date.now()))
    return () => clearTimeout(timer)
  }, [session, logout])
  const api = useCallback(async (path, options) => {
    try {
      return await request(path, { ...options, token: session?.token })
    } catch (error) {
      if (error.status === 401) setSession((current) => current?.token === session?.token ? null : current)
      throw error
    }
  }, [session])
  return <Auth.Provider value={{ user: session?.user, login, logout, api }}>{children}</Auth.Provider>
}

export function useSession() {
  return useContext(Auth)
}

async function getAll(api, path, signal) {
  const items = []
  for (let page = 1; ; page++) {
    const response = await api(`${path}?pageSize=100&page=${page}`, { signal })
    items.push(...response.items)
    if (!response.items.length || page * 100 >= response.pagination.total) return items
  }
}

export function useApi(path, allPages = false) {
  const { api } = useSession()
  const [result, setResult] = useState(null)
  const [revision, setRevision] = useState(0)
  const reload = useCallback(() => setRevision((value) => value + 1), [])
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    const { signal } = controller
    const query = allPages ? getAll(api, path, signal) : api(path, { signal })
    query.then(
      (data) => { if (!signal.aborted) setResult({ path, revision, data }) },
      (error) => { if (!signal.aborted) setResult({ path, revision, error }) },
    )
    return () => controller.abort()
  }, [api, path, allPages, revision])
  const matches = result?.path === path && result.revision === revision
  return { data: matches ? result.data : undefined, error: matches ? result.error : undefined, loading: Boolean(path) && !matches, reload }
}

export function useAction() {
  const [state, setState] = useState({})
  const run = async (work, success) => {
    setState({ busy: true })
    try {
      const result = await work()
      setState({ success })
      return result
    } catch (error) {
      setState({ error })
      return null
    }
  }
  return { ...state, run, reset: () => setState({}) }
}
