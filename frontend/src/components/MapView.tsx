import { Box, IconButton, Tooltip as MuiTooltip } from '@mui/material'
import L from 'leaflet'
import { Fragment, useEffect, useRef, useState } from 'react'
import { CircleMarker, MapContainer, Pane, TileLayer, Tooltip, useMap } from 'react-leaflet'
import { SettledTileLayer, settledCanvas } from '../settle'
import { enableSmoothWheelZoom } from '../smoothZoom'
import { glass } from '../theme'
import type { HeatmapMode, TripPlan } from '../types'
import HeatmapLayer from './HeatmapLayer'
import RoutesLayer from './RoutesLayer'

export interface FocusTarget {
  lat: number
  lon: number
  key: string
}

interface Props {
  plan: TripPlan | null
  selectedId: string
  onSelect: (id: string) => void
  mode: HeatmapMode
  hour: number
  focus: FocusTarget | null
}

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services'

/** Keep more off-screen tiles around so short pans don't need new ones. */
const TILE_OPTS = { updateWhenZooming: false, keepBuffer: 4 } as const

export default function MapView({ plan, selectedId, onSelect, mode, hour, focus }: Props) {
  const first = plan?.routes[0]
  // Tiles and this canvas wait for a zoom burst to end before loading / redrawing (see settle.ts).
  const [renderer] = useState(settledCanvas)
  return (
    <MapContainer
      center={[39.5, -98.35]}
      zoom={5}
      renderer={renderer} // one canvas for all vectors instead of thousands of SVG nodes
      zoomControl={false}
      attributionControl
      // The wheel zooms continuously (SmoothWheelZoom below), so allow any zoom level.
      scrollWheelZoom={false}
      zoomSnap={0}
      style={{ height: '100%', width: '100%', background: '#0a0b0d' }}
    >
      {/*
        Low-resolution backdrop under the imagery: a few zoom-3 tiles, each far larger
        than the screen, scaled up. Its tile level never changes, so zooming only
        rescales it; when zooming out it fills the edges with a blurry preview
        instead of black until the sharp tiles above load. Both imagery layers are
        opaque and the shared tile pane is dimmed once in CSS, so where sharp tiles
        have loaded the backdrop is fully hidden.
      */}
      <TileLayer url={`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`} maxNativeZoom={3} maxZoom={18} keepBuffer={8} zIndex={0} />
      {/* Satellite imagery (dimmed with its pane in index.css), with roads and places on top. No keys needed. */}
      <SettledTileLayer
        {...TILE_OPTS}
        zIndex={1}
        attribution="Imagery &copy; Esri, Maxar, Earthstar Geographics &mdash; Roads &amp; places &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors"
        url={`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`}
        maxZoom={18}
      />
      {/* Roads and names sit above the heatmap (350) but under the routes (410+). */}
      <Pane name="reference" style={{ zIndex: 380, pointerEvents: 'none' }}>
        <SettledTileLayer {...TILE_OPTS} opacity={0.55} url={`${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`} maxZoom={18} />
        <SettledTileLayer {...TILE_OPTS} url={`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`} maxZoom={18} />
      </Pane>
      <SmoothWheelZoom />
      <MapControls plan={plan} />
      <FlyTo focus={focus} />
      {plan && (
        <>
          <FitToPlan plan={plan} />
          <HeatmapLayer heatmap={plan.heatmap} rules={plan.rules} mode={mode} hour={hour} />
          <RoutesLayer routes={plan.routes} selectedId={selectedId} onSelect={onSelect} />
          {first && (
            // Keyed on the selection so the pins are re-added after the routes and stay on top.
            <Fragment key={selectedId}>
              <Endpoint at={first.geometry[0]} label="Origin" kind="origin" />
              <Endpoint at={first.geometry[first.geometry.length - 1]} label="Destination" kind="destination" />
            </Fragment>
          )}
        </>
      )}
    </MapContainer>
  )
}

function SmoothWheelZoom() {
  const map = useMap()
  useEffect(() => enableSmoothWheelZoom(map), [map])
  return null
}

/** Origin: dark dot with a white ring. Destination: white dot with a soft halo. */
function Endpoint({ at, label, kind }: { at: [number, number]; label: string; kind: 'origin' | 'destination' }) {
  const tip = (
    <Tooltip direction="top" offset={[0, -8]}>
      {label}
    </Tooltip>
  )
  if (kind === 'origin') {
    return (
      <CircleMarker center={at} radius={6} pathOptions={{ color: '#ffffff', weight: 3, fillColor: '#0a0b0d', fillOpacity: 1 }}>
        {tip}
      </CircleMarker>
    )
  }
  return (
    <>
      <CircleMarker center={at} radius={15} interactive={false} pathOptions={{ stroke: false, fillColor: '#ffffff', fillOpacity: 0.18 }} />
      <CircleMarker center={at} radius={7} pathOptions={{ color: '#0a0b0d', weight: 3, fillColor: '#ffffff', fillOpacity: 1 }}>
        {tip}
      </CircleMarker>
    </>
  )
}

/** Space the floating panels take up, so routes are never hidden under them. */
function panelPadding(): L.FitBoundsOptions {
  const wide = window.matchMedia('(min-width: 900px)').matches
  return wide
    ? { paddingTopLeft: [430, 150], paddingBottomRight: [370, 190] }
    : { paddingTopLeft: [24, 24], paddingBottomRight: [24, 150] }
}

function fitRoutes(map: L.Map, plan: TripPlan) {
  const bounds = L.latLngBounds(plan.routes.flatMap((r) => r.geometry))
  if (bounds.isValid()) map.fitBounds(bounds, panelPadding())
}

/** Zoom to all routes whenever a new set of routes arrives (not on spacing re-runs). */
function FitToPlan({ plan }: { plan: TripPlan }) {
  const map = useMap()
  const key = plan.routes.map((r) => r.id + r.distance_mi).join()
  const planRef = useRef(plan)
  useEffect(() => {
    planRef.current = plan
  })
  useEffect(() => {
    fitRoutes(map, planRef.current)
  }, [map, key])
  return null
}

function FlyTo({ focus }: { focus: FocusTarget | null }) {
  const map = useMap()
  useEffect(() => {
    if (focus) map.flyTo([focus.lat, focus.lon], Math.max(map.getZoom(), 9), { duration: 0.8 })
  }, [map, focus])
  return null
}

/** Round zoom / fit buttons floating over the map. */
function MapControls({ plan }: { plan: TripPlan | null }) {
  const map = useMap()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current) {
      L.DomEvent.disableClickPropagation(ref.current)
      L.DomEvent.disableScrollPropagation(ref.current)
    }
  }, [])
  const btn = { ...glass, borderRadius: '50%', width: 40, height: 40, color: 'text.primary' }
  return (
    <Box
      ref={ref}
      sx={{
        position: 'absolute',
        zIndex: 1000,
        right: { xs: 12, md: 386 },
        bottom: { xs: 168, md: 32 },
        display: 'flex',
        flexDirection: { xs: 'column', md: 'row' },
        gap: 1,
      }}
    >
      <MuiTooltip title="Zoom in">
        <IconButton sx={btn} onClick={() => map.zoomIn()} aria-label="Zoom in">
          <Icon d="M12 5v14M5 12h14" />
        </IconButton>
      </MuiTooltip>
      <MuiTooltip title="Show all routes">
        <span>
          <IconButton sx={btn} disabled={!plan} onClick={() => plan && fitRoutes(map, plan)} aria-label="Show all routes">
            <Icon d="M12 3v3M12 18v3M3 12h3M18 12h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />
          </IconButton>
        </span>
      </MuiTooltip>
      <MuiTooltip title="Zoom out">
        <IconButton sx={btn} onClick={() => map.zoomOut()} aria-label="Zoom out">
          <Icon d="M5 12h14" />
        </IconButton>
      </MuiTooltip>
    </Box>
  )
}

function Icon({ d }: { d: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <path d={d} />
    </svg>
  )
}
