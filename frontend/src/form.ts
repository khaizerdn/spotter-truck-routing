import type { Place, TripInput } from './types'

export interface FormState {
  origin: Place | null
  destination: Place | null
  departureLocal: string // value of the datetime-local input
  loadLb: string
  spacing: TripInput['spacing_mi']
}

export const MAX_LOAD_LB = 100_000

export function formErrors(f: FormState): string | null {
  if (!f.origin || !f.destination) return 'Choose an origin and a destination from the suggestions.'
  if (!f.departureLocal || Number.isNaN(new Date(f.departureLocal).getTime())) return 'Enter a departure date and time.'
  const load = Number(f.loadLb)
  if (f.loadLb === '' || !Number.isFinite(load) || load < 0 || load > MAX_LOAD_LB)
    return `Load weight must be between 0 and ${MAX_LOAD_LB.toLocaleString()} lb.`
  return null
}
