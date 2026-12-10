import { Alert, Box, LinearProgress, Stack, Typography } from '@mui/material'
import { useCallback, useRef, useState } from 'react'
import { ApiError, planTrip } from './api'
import ForecastBar from './components/ForecastBar'
import InsightsPanel from './components/InsightsPanel'
import MapView, { type FocusTarget } from './components/MapView'
import RouteCard from './components/RouteCard'
import TripForm from './components/TripForm'
import type { FormState } from './form'
import { formatTime, nextWholeHour, toLocalInput } from './format'
import { glass } from './theme'
import type { HeatmapMode, TripInput, TripPlan } from './types'

const LEFT_WIDTH = 392
const RIGHT_WIDTH = 340
const GAP = 16

const initialForm: FormState = {
  origin: null,
  destination: null,
  departureLocal: toLocalInput(nextWholeHour()),
  loadLb: '35000',
  spacing: 25,
}

export default function App() {
  const [form, setForm] = useState<FormState>(initialForm)
  const [plan, setPlan] = useState<TripPlan | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hour, setHour] = useState(0)
  const [mode, setMode] = useState<HeatmapMode>('risk')
  const [playing, setPlaying] = useState(false)
  const [focus, setFocus] = useState<FocusTarget | null>(null)
  const inflight = useRef<AbortController | null>(null)

  const run = useCallback(async (f: FormState) => {
    if (!f.origin || !f.destination) return
    inflight.current?.abort()
    const ctrl = new AbortController()
    inflight.current = ctrl
    const input: TripInput = {
      origin: f.origin,
      destination: f.destination,
      departure: new Date(f.departureLocal).toISOString(),
      load_lb: Number(f.loadLb),
      spacing_mi: f.spacing,
    }
    setLoading(true)
    setError(null)
    try {
      const result = await planTrip(input, ctrl.signal)
      setPlan(result)
      setSelectedId((prev) =>
        result.routes.some((r) => r.id === prev) && prev ? prev : result.recommendation.route_id,
      )
    } catch (e) {
      if (ctrl.signal.aborted) return
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
    } finally {
      if (inflight.current === ctrl) setLoading(false)
    }
  }, [])

  const submit = () => {
    setSelectedId('')
    setHour(0)
    setPlaying(false)
    run(form)
  }

  // Changing the spacing re-plans straight away when there are results on screen.
  const changeSpacing = (spacing: FormState['spacing']) => {
    const next = { ...form, spacing }
    setForm(next)
    if (plan) run(next)
  }

  const selected = plan?.routes.find((r) => r.id === selectedId)
  const ranked = plan ? [...plan.routes].sort((a, b) => a.rank - b.rank) : []

  // Desktop: full-screen map with floating glass panels. Phones: the map on
  // top, then the panels stacked underneath in a scrolling page.
  const floating = (side: 'left' | 'right', width: number, fitContent = false) =>
    ({
      position: { xs: 'static', md: 'absolute' },
      top: GAP,
      bottom: fitContent ? 'auto' : GAP,
      maxHeight: { md: `calc(100% - ${GAP * 2}px)` },
      [side]: GAP,
      width: { xs: 'auto', md: width },
      m: { xs: 1.5, md: 0 },
      zIndex: 1100,
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
      ...glass,
    }) as const

  return (
    <Box sx={{ position: 'relative', height: { md: '100dvh' }, overflow: { md: 'hidden' }, bgcolor: 'background.default' }}>
      <Box sx={{ position: { xs: 'relative', md: 'absolute' }, inset: { md: 0 }, height: { xs: '62dvh', md: 'auto' } }}>
        <MapView plan={plan} selectedId={selectedId} onSelect={setSelectedId} mode={mode} hour={hour} focus={focus} />

        {/* Title over the map */}
        <Box
          sx={{
            position: 'absolute',
            zIndex: 1000,
            top: { xs: 14, md: 26 },
            left: { xs: 16, md: LEFT_WIDTH + GAP * 2 + 12 },
            right: { md: RIGHT_WIDTH + GAP * 2 + 12 },
            pointerEvents: 'none',
            textShadow: '0 2px 16px rgba(0,0,0,0.6)',
          }}
        >
          <Typography component="h1" sx={{ fontSize: { xs: 24, md: 38 }, fontWeight: 300, letterSpacing: '-0.01em' }}>
            Weather Routing
          </Typography>
          {plan && form.origin && form.destination && (
            <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap', rowGap: 1 }}>
              <Chip>{`${shortName(form.origin.label)} → ${shortName(form.destination.label)}`}</Chip>
              <Chip>{`Departs ${formatTime(plan.departure)}`}</Chip>
              <Chip>{`${plan.load_lb.toLocaleString()} lb`}</Chip>
            </Stack>
          )}
        </Box>

        {plan && (
          <Box
            sx={{
              position: 'absolute',
              zIndex: 1000,
              bottom: { xs: 12, md: GAP },
              left: { xs: 12, md: LEFT_WIDTH + GAP * 2 },
              right: { xs: 12, md: RIGHT_WIDTH + GAP * 2 + 150 },
              maxWidth: 760,
            }}
          >
            <ForecastBar plan={plan} hour={hour} onHour={setHour} mode={mode} onMode={setMode} playing={playing} onPlaying={setPlaying} />
          </Box>
        )}
      </Box>

      {/* Left: trip and routes */}
      <Box component="aside" sx={floating('left', LEFT_WIDTH)}>
        <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', px: 2.5, pt: 2.25, pb: 1.5 }}>
          <Logo />
          <Typography sx={{ fontSize: 14, fontWeight: 500 }}>Truck Weather Router</Typography>
        </Stack>
        {loading && <LinearProgress />}
        <Box sx={{ overflowY: 'auto', px: 2.5, pb: 2.5, pt: loading ? 1.25 : 1.5 }}>
          <TripForm value={form} onChange={setForm} onSubmit={submit} onSpacingChange={changeSpacing} loading={loading} />
          {error && (
            <Alert severity="error" variant="outlined" sx={{ mt: 2 }}>
              {error}
            </Alert>
          )}
          {plan && (
            <>
              <Stack direction="row" sx={{ alignItems: 'baseline', mt: 3, mb: 1 }}>
                <Typography variant="overline" color="text.secondary" sx={{ flexGrow: 1 }}>
                  Routes
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  ranked by risk, then time
                </Typography>
              </Stack>
              <Stack spacing={1}>
                {ranked.map((r) => (
                  <RouteCard key={r.id} route={r} selected={r.id === selectedId} onSelect={setSelectedId} />
                ))}
              </Stack>
            </>
          )}
          {!plan && !loading && !error && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2.5, lineHeight: 1.6 }}>
              Compare three truck routes by the forecast weather the truck will meet at each checkpoint, its load and the
              travel time.
            </Typography>
          )}
        </Box>
      </Box>

      {/* Right: selected route and alerts */}
      {plan && selected && (
        <Box component="aside" sx={floating('right', RIGHT_WIDTH, true)}>
          <Box sx={{ overflowY: 'auto', p: 2.5 }}>
            <InsightsPanel
              plan={plan}
              route={selected}
              onFocus={(cp) => setFocus({ lat: cp.lat, lon: cp.lon, key: `${selected.id}-${cp.index}-${Date.now()}` })}
            />
          </Box>
        </Box>
      )}
    </Box>
  )
}

function shortName(label: string): string {
  return label.split(',')[0]
}

function Chip({ children }: { children: string }) {
  return (
    <Box
      component="span"
      sx={{ ...glass, borderRadius: 999, px: 1.5, py: 0.5, fontSize: 13, color: 'text.primary', boxShadow: 'none' }}
    >
      {children}
    </Box>
  )
}

function Logo() {
  return (
    <Box
      sx={{
        width: 30,
        height: 30,
        borderRadius: '9px',
        bgcolor: '#eceef1',
        color: '#0a0b0d',
        display: 'grid',
        placeItems: 'center',
      }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
        <path d="M4 17c3-6 6-1 9-6s4-5 7-5" />
        <circle cx="4" cy="17" r="1.6" fill="currentColor" />
        <circle cx="20" cy="6" r="1.6" fill="currentColor" />
      </svg>
    </Box>
  )
}
