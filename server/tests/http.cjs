const supertest = require('supertest')

const { TEST_BASE_URL, TEST_DEMO_PASSWORD } = process.env
if (!TEST_BASE_URL || !TEST_DEMO_PASSWORD) {
  throw new Error('Set TEST_BASE_URL to a local API backed by a disposable seeded database and set TEST_DEMO_PASSWORD')
}

const url = new URL(TEST_BASE_URL)
if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
  throw new Error('The integration tests require a local HTTP server')
}

const api = supertest(url.origin)
const root = '/api/v1'

function login(email, password = TEST_DEMO_PASSWORD) {
  return api.post(`${root}/auth/login`).send({ email, password })
}

function authorized(method, path, token) {
  return api[method](`${root}${path}`).auth(token, { type: 'bearer' })
}

module.exports = { api, root, login, authorized }
