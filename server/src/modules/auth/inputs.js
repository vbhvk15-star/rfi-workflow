import { z } from 'zod'

export const emailInput = z.string().trim().toLowerCase().pipe(z.email().max(254))
export const newPasswordInput = z.string().min(12).max(1024)
