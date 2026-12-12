import { ApiError } from './errors'
import type { NeedsWeather, Place, TripInput, TripPlan, WeatherUpload } from './types'
import { fetchBrowserWeather } from './weather'

export { ApiError }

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

/**
 * Plan a trip. If the server could not get the forecasts itself (Open-Meteo
 * limits shared hosting addresses), it replies `needs_weather`; the browser
 * then fetches them from Open-Meteo and sends the same trip again with them.
 */
export async function planTrip(input: TripInput, signal?: AbortSignal): Promise<TripPlan> {
  const first = await postTrip(input, signal)
  if (!('needs_weather' in first)) return first
  const weather = await fetchBrowserWeather(first.needs_weather, signal)
  const second = await postTrip({ ...input, weather }, signal)
  if ('needs_weather' in second) throw new ApiError('The weather service is busy right now. Try again in a few minutes.')
  return second
}

function postTrip(
  body: TripInput & { weather?: WeatherUpload },
  signal?: AbortSignal,
): Promise<TripPlan | { needs_weather: NeedsWeather }> {
  return request('/api/routes/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
}
