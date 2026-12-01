export const roles = {
  CONTRACTOR: 'Contractor', ENGINEER: 'Engineer', PROJECT_MANAGER: 'Project Manager', ADMIN: 'Admin',
}
export const statuses = {
  DRAFT: 'Draft', SUBMITTED: 'Submitted', SCHEDULED: 'Scheduled', INSPECTED: 'Inspected',
  APPROVED: 'Approved', REJECTED: 'Rejected', PARTLY_APPROVED: 'Partly approved', RESERVED: 'Reserved',
  UNDER_INSPECTION: 'Under inspection', NOT_STARTED: 'Not started',
}

export const chainage = (metres) => `${Math.floor(metres / 1000)}+${String(metres % 1000).padStart(3, '0')}`
export const span = ({ fromM, toM }) => `${chainage(fromM)} – ${chainage(toM)}`
export const lengthOf = (ranges) => ranges.reduce((total, { fromM, toM }) => total + toM - fromM, 0)
export const number = (value, decimals = 0) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: decimals }).format(value)
export const km = (value) => `${number(value, 3)} km`
export const dateTime = (value) => value ? new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
}).format(new Date(value)) : '—'
export const monthLabel = (month) => new Intl.DateTimeFormat('en-IN', {
  month: 'long', year: 'numeric', timeZone: 'UTC',
}).format(new Date(`${month}-01T00:00:00Z`))

export function parseChainage(value) {
  const clean = value.trim()
  const match = /^(\d+)\+(\d{3})$/.exec(clean)
  if (!match && !/^\d+$/.test(clean)) return null
  const metres = match ? Number(match[1]) * 1000 + Number(match[2]) : Number(clean)
  return Number.isSafeInteger(metres) ? metres : null
}

export function validateRange(from, to, length = 20000) {
  const fromM = parseChainage(from)
  const toM = parseChainage(to)
  return fromM === null || toM === null || fromM < 0 || toM > length || toM <= fromM ? null : { fromM, toM }
}
