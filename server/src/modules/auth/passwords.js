import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const deriveKey = promisify(scrypt)
const parameters = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const hashFormat = /^scrypt\$32768\$8\$3\$([0-9a-f]{32})\$([0-9a-f]{128})$/
const dummySalt = randomBytes(16)
const dummyKey = randomBytes(64)

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = await deriveKey(password, salt, 64, parameters)
  return `scrypt$32768$8$3$${salt.toString('hex')}$${key.toString('hex')}`
}

export async function verifyPassword(password, storedHash) {
  const match = hashFormat.exec(storedHash ?? '')
  const salt = match ? Buffer.from(match[1], 'hex') : dummySalt
  const key = match ? Buffer.from(match[2], 'hex') : dummyKey
  const candidate = await deriveKey(password, salt, key.length, parameters)
  return timingSafeEqual(key, candidate) && match !== null
}
