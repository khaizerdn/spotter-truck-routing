import type { Place, TripInput, TripPlan } from './types'

export class ApiError extends Error {}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let resp: Response
  try {
    resp = await fetch(url, init)
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.')
  }
  const body = await resp.json().catch(() => ({}))
  if (!resp.ok) {
    const fields = body.fields ? Object.values(body.fields as Record<string, string[]>).flat().join(' ') : ''
    throw new ApiError([body.error ?? `Request failed (${resp.status}).`, fields].filter(Boolean).join(' '))
  }
  return body as T
}

export async function searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]> {
  const data = await request<{ results: Place[] }>(`/api/geocode/?q=${encodeURIComponent(q)}`, { signal })
  return data.results
}

export function planTrip(input: TripInput, signal?: AbortSignal): Promise<TripPlan> {
  return request<TripPlan>('/api/routes/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  })
}
