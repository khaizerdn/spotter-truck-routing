/**
 * Fetching forecasts from Open-Meteo in the browser.
 *
 * Open-Meteo's free tier limits requests per IP address, and hosting platforms
 * share outgoing addresses between many apps, so the server can be refused
 * even when this app has made few calls. Then the server answers
 * `needs_weather` with the exact points and query it needs; this module fetches
 * them from the visitor's own address and returns them for the server to score.
 */
import { ApiError } from './errors'
import type { NeedsWeather, WeatherUpload } from './types'

const URL = 'https://api.open-meteo.com/v1/forecast'
const CHUNK = 100 // locations per request, as on the server
const PARALLEL = 4
const VARIABLES = ['wind_speed_10m', 'wind_gusts_10m', 'rain', 'showers', 'snowfall'] as const

type Hourly = Record<(typeof VARIABLES)[number], (number | null)[]>

/** Forecasts already fetched this session, so a spacing change only fetches new points. */
const cache = new Map<string, Hourly>()
const MAX_CACHED = 5000

export async function fetchBrowserWeather(needs: NeedsWeather, signal?: AbortSignal): Promise<WeatherUpload> {
  const key = (p: [number, number]) => `${p[0]},${p[1]},${needs.start},${needs.end}`
  const missing = needs.points.filter((p) => !cache.has(key(p)))

  const chunks: [number, number][][] = []
  for (let i = 0; i < missing.length; i += CHUNK) chunks.push(missing.slice(i, i + CHUNK))
  for (let i = 0; i < chunks.length; i += PARALLEL) {
    await Promise.all(chunks.slice(i, i + PARALLEL).map((c) => fetchChunk(c, needs, signal, key)))
  }

  if (cache.size > MAX_CACHED) cache.clear()
  return {
    start: needs.start,
    end: needs.end,
    points: needs.points,
    hourly: needs.points.map((p) => {
      const h = cache.get(key(p))
      if (!h) throw new ApiError('The weather service returned an incomplete forecast. Try again.')
      return h
    }),
  }
}

async function fetchChunk(
  points: [number, number][],
  needs: NeedsWeather,
  signal: AbortSignal | undefined,
  key: (p: [number, number]) => string,
) {
  const params = new URLSearchParams({
    ...needs.query,
    latitude: points.map((p) => p[0]).join(','),
    longitude: points.map((p) => p[1]).join(','),
  })
  let resp: Response
  try {
    resp = await fetch(`${URL}?${params}`, { signal })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError('Could not reach the weather service (Open-Meteo). Check your connection and try again.')
  }
  if (resp.status === 429) {
    throw new ApiError('The weather service (Open-Meteo) is limiting requests from your network. Wait a minute and try again.')
  }
  if (!resp.ok) throw new ApiError(`The weather service returned an error (${resp.status}). Try again.`)

  const body = await resp.json()
  const items: { hourly?: Record<string, (number | null)[]> }[] = Array.isArray(body) ? body : [body]
  if (items.length !== points.length) throw new ApiError('The weather service returned an unexpected response.')
  items.forEach((item, i) => {
    const h = item.hourly ?? {}
    // Only the variables the server reads, so the upload stays small.
    cache.set(key(points[i]), Object.fromEntries(VARIABLES.map((v) => [v, h[v] ?? []])) as Hourly)
  })
}
