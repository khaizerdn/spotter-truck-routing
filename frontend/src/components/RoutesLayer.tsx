import { Box, Stack, Typography } from '@mui/material'
import L from 'leaflet'
import { Fragment, memo, useEffect, useMemo, useState } from 'react'
import { CircleMarker, Marker, Polyline, Popup, useMap } from 'react-leaflet'
import { formatShortDuration, formatTime } from '../format'
import { LEVEL_COLORS, factorLabel } from '../risk'
import { tile } from '../theme'
import type { Checkpoint, RouteOption } from '../types'
import LevelPill from './LevelPill'

interface Props {
  routes: RouteOption[]
  selectedId: string
  onSelect: (id: string) => void
}

const ALT_LINE = '#c3c8cf'
const ALT_HOVER = '#eceef1'
const ROUND = { lineCap: 'round', lineJoin: 'round' } as const

/**
 * All routes and their checkpoints, drawn into the map's single shared canvas.
 * A canvas paints layers in the order they were added, so the selected route is
 * added last to sit on top. Keying on the selection re-adds everything in that
 * order whenever the selection changes. One canvas instead of one per pane keeps
 * zooming smooth: each canvas is a full-screen bitmap redrawn after every zoom.
 *
 * Each route also gets a clickable label pill ("B · 17h 39m") where it is
 * furthest from the other routes, so labels never sit on a shared stretch.
 */
function RoutesLayer({ routes, selectedId, onSelect }: Props) {
  const zoom = useMapZoom()
  const selected = routes.find((r) => r.id === selectedId)
  const others = routes.filter((r) => r.id !== selectedId)
  const labels = useMemo(() => labelPoints(routes), [routes])

  return (
    <Fragment key={selectedId}>
      {others.map((r) => (
        <AlternateRoute key={r.id} route={r} onSelect={onSelect} />
      ))}
      {selected && <SelectedRoute route={selected} zoom={zoom} />}
      {routes.map((r) => (
        <RouteLabel key={`label-${r.id}`} route={r} at={labels[r.id]} selected={r.id === selectedId} onSelect={onSelect} />
      ))}
    </Fragment>
  )
}

/** The map's zoom level, updated once each zoom finishes (not every frame). */
function useMapZoom(): number {
  const map = useMap()
  const [zoom, setZoom] = useState(() => map.getZoom())
  useEffect(() => {
    const update = () => setZoom(map.getZoom())
    map.on('zoomend', update)
    return () => {
      map.off('zoomend', update)
    }
  }, [map])
  return zoom
}

/**
 * Dot sizes that follow the zoom, like a modern maps app: always clearly wider
 * than the 3 px line, a little smaller when zoomed out so they don't crowd,
 * growing as you zoom in up to a cap. Risky checkpoints are always larger.
 */
function dotRadius(zoom: number, alert: boolean): number {
  const low = Math.min(6, Math.max(3.5, zoom - 2)) // 3.5 px up to zoom 5.5, 6 px from zoom 8
  return alert ? low + 2 : low
}

/** A thin, see-through grey line; brightens on hover, click to select. */
function AlternateRoute({ route, onSelect }: { route: RouteOption; onSelect: (id: string) => void }) {
  return (
    <Polyline
      positions={route.geometry}
      pathOptions={{ ...ROUND, color: ALT_LINE, weight: 3, opacity: 0.65 }}
      eventHandlers={{
        click: () => onSelect(route.id),
        mouseover: (e) => (e.target as L.Polyline).setStyle({ color: ALT_HOVER, opacity: 0.95 }),
        mouseout: (e) => (e.target as L.Polyline).setStyle({ color: ALT_LINE, opacity: 0.65 }),
      }}
    />
  )
}

/** A thin, see-through risk-coloured line with no outline; checkpoint dots sit on top. */
function SelectedRoute({ route, zoom }: { route: RouteOption; zoom: number }) {
  return (
    <>
      {route.segments.map((s, i) => (
        <Polyline
          key={`line-${i}`}
          positions={s.coords}
          interactive={false}
          pathOptions={{ ...ROUND, color: LEVEL_COLORS[s.level], weight: 3, opacity: 0.55 }}
        />
      ))}
      {route.checkpoints.map((cp) => {
        const radius = dotRadius(zoom, cp.level !== 'Low')
        return <CheckpointMarker key={cp.index} route={route} cp={cp} radius={radius} />
      })}
    </>
  )
}

/** See-through dots, a little wider than the line. Moderate and above get a thin white ring. */
function CheckpointMarker({ route, cp, radius }: { route: RouteOption; cp: Checkpoint; radius: number }) {
  const alert = cp.level !== 'Low'
  return (
    <CircleMarker
      center={[cp.lat, cp.lon]}
      radius={radius}
      pathOptions={
        alert
          ? { color: '#ffffff', weight: 1.5, opacity: 0.9, fillColor: LEVEL_COLORS[cp.level], fillOpacity: 0.95 }
          : { stroke: false, fillColor: LEVEL_COLORS[cp.level], fillOpacity: 0.85 }
      }
    >
      <Popup>
        <CheckpointDetails route={route} cp={cp} />
      </Popup>
    </CircleMarker>
  )
}

function RouteLabel({
  route,
  at,
  selected,
  onSelect,
}: {
  route: RouteOption
  at: [number, number]
  selected: boolean
  onSelect: (id: string) => void
}) {
  const icon = useMemo(
    () =>
      L.divIcon({
        className: 'route-label-anchor',
        iconSize: [0, 0],
        // Only our own id (A/B/C) and a formatted number go into the HTML.
        html:
          `<div class="route-label${selected ? ' is-selected' : ''}">` +
          `<b>${route.id}</b><span>${formatShortDuration(route.duration_h)}</span>` +
          (route.recommended ? '<i class="rec" title="Recommended"></i>' : '') +
          '</div>',
      }),
    [route.id, route.duration_h, route.recommended, selected],
  )
  return (
    <Marker
      position={at}
      icon={icon}
      keyboard={false}
      zIndexOffset={selected ? 1000 : 0}
      eventHandlers={{ click: () => onSelect(route.id) }}
    />
  )
}

/**
 * Where to put each route's label: the point (away from both ends) that is
 * furthest from every other route, and not too close to a label already placed.
 * With a single route, its middle.
 */
function labelPoints(routes: RouteOption[]): Record<string, [number, number]> {
  const sample = (pts: [number, number][], n: number) => pts.filter((_, i) => i % Math.max(1, Math.ceil(pts.length / n)) === 0)
  // Rough planar distance in degrees, with longitude shrunk by latitude.
  const dist2 = (p: [number, number], q: [number, number]) => {
    const dx = (p[1] - q[1]) * Math.cos((p[0] * Math.PI) / 180)
    const dy = p[0] - q[0]
    return dx * dx + dy * dy
  }
  const all = routes.flatMap((r) => r.geometry)
  const lats = all.map((p) => p[0])
  const lons = all.map((p) => p[1])
  const diag2 = dist2([Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)])
  const minGap2 = diag2 * 0.18 * 0.18 // keep labels ~18% of the map's span apart

  const out: Record<string, [number, number]> = {}
  const placed: [number, number][] = []
  for (const r of routes) {
    const g = r.geometry
    const others = routes.filter((o) => o.id !== r.id).flatMap((o) => sample(o.geometry, 300))
    const candidates = sample(g.slice(Math.floor(g.length * 0.15), Math.ceil(g.length * 0.85)), 150)
    let best = g[Math.floor(g.length / 2)]
    let bestScore = -Infinity
    for (const p of candidates) {
      const fromRoutes = others.length ? Math.min(...others.map((q) => dist2(p, q))) : 0
      const crowded = placed.some((q) => dist2(p, q) < minGap2)
      const score = fromRoutes - (crowded ? diag2 : 0) // crowded spots only win if nothing else is free
      if (score > bestScore) {
        bestScore = score
        best = p
      }
    }
    placed.push(best)
    out[r.id] = best
  }
  return out
}

function CheckpointDetails({ route, cp }: { route: RouteOption; cp: Checkpoint }) {
  const w = cp.weather
  const last = cp.index === route.checkpoints.length - 1
  const title = cp.index === 0 ? 'Origin' : last ? 'Destination' : `Checkpoint ${cp.index}`
  return (
    <Box sx={{ width: 236, '& p': { m: 0 } /* override Leaflet's popup paragraph margins */ }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Box sx={{ flexGrow: 1 }}>
          <Typography variant="overline" color="text.secondary" sx={{ display: 'block', lineHeight: 1.4 }}>
            {route.name} · mile {Math.round(cp.mile)}
          </Typography>
          <Typography sx={{ fontSize: 15, fontWeight: 500 }}>{title}</Typography>
        </Box>
        <LevelPill level={cp.level} />
      </Stack>
      <Typography variant="body2" sx={{ mt: 1 }}>
        ETA {formatTime(cp.eta)}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        Forecast hour {formatTime(cp.forecast_hour)}
      </Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mt: 1.25 }}>
        <Stat label="Gusts" value={w.gust_mph} unit="mph" strong={cp.factor === 'wind'} />
        <Stat label="Sustained" value={w.wind_mph} unit="mph" />
        <Stat label="Rain" value={w.rain_in_hr} unit="in/hr" strong={cp.factor === 'rain'} />
        <Stat label="Snow" value={w.snow_in_hr} unit="in/hr" strong={cp.factor === 'snow'} />
      </Box>
      {cp.factor && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          Level set by {factorLabel(cp.factor)}
          {cp.load_rule ? ' and the load-weight rule' : ''}.
        </Typography>
      )}
    </Box>
  )
}

function Stat({ label, value, unit, strong }: { label: string; value: number; unit: string; strong?: boolean }) {
  return (
    <Box sx={{ ...tile, px: 1.25, py: 0.75, borderColor: strong ? 'rgba(255,255,255,0.25)' : undefined }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
        {label}
      </Typography>
      <Typography sx={{ fontSize: 17, fontWeight: 300, fontVariantNumeric: 'tabular-nums' }}>
        {value}
        <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
          {unit}
        </Typography>
      </Typography>
    </Box>
  )
}

export default memo(RoutesLayer)
