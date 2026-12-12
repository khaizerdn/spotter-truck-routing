// Shapes of the Django API responses (backend/routing/planner.py).

export type LevelName = 'Low' | 'Moderate' | 'High' | 'Severe' | 'No Travel'
export type LatLngTuple = [number, number]

export interface Place {
  label: string
  lat: number
  lon: number
}

export interface CheckpointWeather {
  wind_mph: number
  gust_mph: number
  rain_in_hr: number
  snow_in_hr: number
}

export interface Checkpoint {
  index: number
  mile: number
  lat: number
  lon: number
  eta: string
  eta_hours: number
  forecast_hour: string
  level: LevelName
  factor: '' | 'wind' | 'rain' | 'snow'
  load_rule: boolean
  weather: CheckpointWeather
}

export interface RouteOption {
  id: string
  name: string
  distance_mi: number
  duration_h: number
  arrival: string
  geometry: LatLngTuple[]
  segments: { level: LevelName; coords: LatLngTuple[] }[]
  checkpoints: Checkpoint[]
  summary: {
    miles_by_level: Record<LevelName, number>
    average_risk: number
    worst_level: LevelName
  }
  rank: number
  recommended: boolean
}

export type HeatmapMode = 'risk' | 'wind' | 'rain' | 'snow'

export interface Heatmap {
  bounds: { south: number; west: number; north: number; east: number }
  rows: number
  cols: number
  start: string
  hours: number
  cells: [number, number][]
  values: Record<HeatmapMode, number[][]>
}

export interface ScaleRule {
  unit: string
  bounds: [number, number, number, number]
  no_travel_inclusive: boolean
}

export interface TripPlan {
  departure: string
  load_lb: number
  spacing_mi: number
  routes: RouteOption[]
  recommendation: {
    route_id: string
    ranking: string[]
    reason: string
    all_routes_unsafe: boolean
  }
  heatmap: Heatmap
  rules: { levels: LevelName[]; wind: ScaleRule; rain: ScaleRule; snow: ScaleRule }
  warnings: string[]
}

export interface TripInput {
  origin: Place
  destination: Place
  departure: string // ISO 8601 with time zone
  load_lb: number
  spacing_mi: 10 | 25 | 50
}

/** The server could not get forecasts itself: fetch these from Open-Meteo in the browser. */
export interface NeedsWeather {
  points: [number, number][]
  start: string
  end: string
  /** Open-Meteo query parameters (variables, units, hours), without the locations. */
  query: Record<string, string>
}

/** Forecasts fetched by the browser, posted back with the same trip. */
export interface WeatherUpload {
  start: string
  end: string
  points: [number, number][]
  hourly: Record<string, (number | null)[]>[]
}
