const { randomUUID } = require('node:crypto')
const jwt = require('jsonwebtoken')
const { api, root, login, authorized } = require('./http.cjs')

jest.setTimeout(30_000)

const testsSuffix = randomUUID().slice(0, 8)
const password = 'Testing-roadworks-3!'

let admin
let contractor
let engineer
let manager
let firstPackage
let secondPackage

beforeAll(async () => {
  admin = (await login('admin@rodic.example').expect(200)).body
  contractor = (await login('  CONTRACTOR@RODIC.EXAMPLE  ').expect(200)).body
  engineer = (await login('engineer-one@rodic.example').expect(200)).body
  manager = (await login('manager@rodic.example').expect(200)).body
  const list = await authorized('get', '/packages', admin.token).expect(200)
  firstPackage = list.body.items.find(({ code }) => code === 'PKG-1')
  secondPackage = list.body.items.find(({ code }) => code === 'PKG-2')
})

test('all four roles can log in and get the current account and accessible package IDs', async () => {
  for (const [loginResult, role] of [
    [admin, 'ADMIN'], [contractor, 'CONTRACTOR'], [engineer, 'ENGINEER'], [manager, 'PROJECT_MANAGER'],
  ]) {
    expect(loginResult.user).toMatchObject({ role, active: true })
    expect(loginResult.user).not.toHaveProperty('passwordHash')
    const decoded = jwt.decode(loginResult.token)
    expect(decoded.sub).toBe(loginResult.user.id)
    expect(decoded.exp - decoded.iat).toBe(900)
    expect(new Date(loginResult.expiresAt).getTime()).toBe(decoded.exp * 1000)

    const me = await authorized('get', '/auth/me', loginResult.token).expect(200)
    expect(me.body).toMatchObject({ id: loginResult.user.id, role })
    expect(me.body.packageIds).toContain(firstPackage.id)
    expect(me.body).not.toHaveProperty('authVersion')
  }
})

test('wrong and unknown credentials receive the same response and invalid input gets 400', async () => {
  const wrong = await login('contractor@rodic.example', 'wrong-password').expect(401)
  const unknown = await login('unknown@rodic.example').expect(401)
  expect(wrong.body).toEqual(unknown.body)
  expect(wrong.body.code).toBe('INVALID_CREDENTIALS')
  await login('invalid-email').expect(400)
})

test('protected routes reject missing, malformed, and incorrectly signed bearer tokens', async () => {
  await api.get(`${root}/auth/me`).expect('WWW-Authenticate', 'Bearer').expect(401)
  await api.get(`${root}/packages`).expect(401)
  await authorized('get', '/auth/me', 'malformed').expect(401)
  const [header, payload, signature] = admin.token.split('.')
  const altered = `${header}.${payload}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`
  await authorized('get', '/auth/me', altered).expect(401)
})

test('non-admins cannot read the user directory or modify package configuration', async () => {
  for (const { token } of [contractor, engineer, manager]) {
    await authorized('get', '/users', token).expect(403)
    await authorized('patch', `/packages/${firstPackage.id}`, token).send({ name: 'Forbidden' }).expect(403)
  }
})

test('package lists and details are scoped, and out-of-scope and missing packages are indistinguishable', async () => {
  const visible = await authorized('get', '/packages?page=1&pageSize=1', contractor.token).expect(200)
  expect(visible.body.items.map(({ id }) => id)).toEqual([firstPackage.id])
  expect(visible.body.pagination).toEqual({ page: 1, pageSize: 1, total: 1 })
  const ownPackage = await authorized('get', `/packages/${firstPackage.id}`, contractor.token).expect(200)
  expect(ownPackage.body.layers.find(({ code }) => code === 'GSB').waitHours).toBe(24)
  const hidden = await authorized('get', `/packages/${secondPackage.id}`, contractor.token).expect(404)
  const missing = await authorized('get', `/packages/${randomUUID()}`, contractor.token).expect(404)
  expect(hidden.body).toEqual(missing.body)
  await authorized('get', `/packages/${secondPackage.id}`, engineer.token).expect(404)
  await authorized('get', `/packages/${secondPackage.id}`, manager.token).expect(200)
  await authorized('get', `/packages/${secondPackage.id}`, admin.token).expect(200)
})

test('user creation, assignment changes, and role changes use current database access', async () => {
  const email = `scoped-${testsSuffix}@rodic.example`
  const created = await authorized('post', '/users', admin.token)
    .send({ email, name: 'Scoped test user', password, role: 'CONTRACTOR' }).expect(201)
  const { id } = created.body
  expect(created.body).not.toHaveProperty('passwordHash')
  const { token } = (await login(email, password).expect(200)).body
  expect((await authorized('get', '/packages', token).expect(200)).body.items).toEqual([])

  await authorized('put', `/users/${id}/packages`, admin.token).send({ packageIds: [firstPackage.id] }).expect(200)
  await authorized('get', `/packages/${firstPackage.id}`, token).expect(200)
  await authorized('put', `/users/${id}/packages`, admin.token).send({ packageIds: [randomUUID()] }).expect(404)
  await authorized('get', `/packages/${firstPackage.id}`, token).expect(200)
  await authorized('put', `/users/${id}/packages`, admin.token).send({ packageIds: [secondPackage.id] }).expect(200)
  await authorized('get', `/packages/${firstPackage.id}`, token).expect(404)
  await authorized('get', `/packages/${secondPackage.id}`, token).expect(200)

  const changed = await authorized('patch', `/users/${id}`, admin.token).send({ role: 'ENGINEER' }).expect(200)
  expect(changed.body).toMatchObject({ role: 'ENGINEER', packageIds: [] })
  await authorized('get', '/auth/me', token).expect(401)
  const updated = (await login(email, password).expect(200)).body
  expect(updated.user.role).toBe('ENGINEER')
  await authorized('get', `/packages/${secondPackage.id}`, updated.token).expect(404)
})

test('password changes and deactivation invalidate existing tokens and preserve generic login failures', async () => {
  const email = `credentials-${testsSuffix}@rodic.example`
  const created = await authorized('post', '/users', admin.token)
    .send({ email, name: 'Credential test user', password, role: 'ENGINEER' }).expect(201)
  const id = created.body.id
  const oldToken = (await login(email, password).expect(200)).body.token
  const newPassword = `${password}-updated`
  const updated = await authorized('patch', `/users/${id}`, admin.token).send({ password: newPassword }).expect(200)
  expect(updated.body).not.toHaveProperty('password')
  await authorized('get', '/auth/me', oldToken).expect(401)
  await login(email, password).expect(401)

  const token = (await login(email, newPassword).expect(200)).body.token
  await authorized('patch', `/users/${id}`, admin.token).send({ active: false }).expect(200)
  const inactiveLogin = await login(email, newPassword).expect(401)
  expect(inactiveLogin.body.code).toBe('INVALID_CREDENTIALS')
  await authorized('get', '/auth/me', token).expect(401)
  await authorized('patch', `/users/${id}`, admin.token).send({ active: true }).expect(200)
  await authorized('get', '/auth/me', token).expect(401)
})

test('package setup keeps stable layer IDs and protects construction history', async () => {
  const code = `test-${testsSuffix}`
  const created = await authorized('post', '/packages', admin.token).send({ code, name: 'Test Road' }).expect(201)
  expect(created.body).toMatchObject({ code: code.toUpperCase(), lengthM: 20000 })
  const { id, layers } = created.body
  expect(layers.map((layer) => layer.code)).toEqual(['EMB', 'SUB', 'GSB', 'WMM', 'DBM', 'BC'])
  expect(layers.map(({ waitHours }) => waitHours)).toEqual([0, 0, 0, 0, 0, null])
  await authorized('patch', `/packages/${id}`, admin.token).send({ code: 'CHANGED' }).expect(400)
  const renamed = await authorized('patch', `/packages/${id}`, admin.token).send({ name: 'Renamed Road' }).expect(200)
  expect(renamed.body.name).toBe('Renamed Road')

  const reversed = [...layers].reverse().map(({ code: layerCode, name }) => ({ code: layerCode, name }))
  const reordered = await authorized('put', `/packages/${id}/layers`, admin.token).send({ layers: reversed }).expect(200)
  expect(reordered.body.layers.map((layer) => layer.id)).toEqual([...layers].reverse().map((layer) => layer.id))
  const [{ id: newSupport }, ...rest] = reordered.body.layers
  await authorized('put', `/packages/${id}/layers/${newSupport}/curing-rule`, admin.token).send({ waitHours: 12 }).expect(200)
  await authorized('put', `/packages/${id}/layers/${rest.at(-1).id}/curing-rule`, admin.token).send({ waitHours: 12 }).expect(422)
  const locked = await authorized('put', `/packages/${firstPackage.id}/layers`, admin.token).send({ layers: reversed }).expect(409)
  expect(locked.body.code).toBe('LAYER_CONFIGURATION_LOCKED')
})

test('the last active administrator cannot be deactivated', async () => {
  const result = await authorized('patch', `/users/${admin.user.id}`, admin.token).send({ active: false }).expect(409)
  expect(result.body.code).toBe('LAST_ADMIN')
})
