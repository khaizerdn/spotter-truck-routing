import { Box, IconButton, Slider, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { useEffect, useRef } from 'react'
import { formatTime } from '../format'
import { LEVEL_COLORS, LEVELS, MODE_LABELS } from '../risk'
import { glass } from '../theme'
import type { HeatmapMode, TripPlan } from '../types'

interface Props {
  plan: TripPlan
  hour: number
  onHour: (h: number) => void
  mode: HeatmapMode
  onMode: (m: HeatmapMode) => void
  playing: boolean
  onPlaying: (p: boolean) => void
}

const MAX_HOUR = 48
const HOURS_PER_SECOND = 4

export default function ForecastBar({ plan, hour, onHour, mode, onMode, playing, onPlaying }: Props) {
  usePlayback(playing, hour, onHour, () => onPlaying(false))
  const at = new Date(new Date(plan.heatmap.start).getTime() + Math.round(hour) * 3600_000)

  return (
    <Box sx={{ ...glass, px: 2.5, pt: 1.5, pb: 1.25 }}>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
        <IconButton
          onClick={() => {
            if (!playing && hour >= MAX_HOUR) onHour(0)
            onPlaying(!playing)
          }}
          aria-label={playing ? 'Pause forecast' : 'Play forecast'}
          sx={{ bgcolor: '#eceef1', color: '#0a0b0d', width: 38, height: 38, '&:hover': { bgcolor: '#ffffff' } }}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </IconButton>
        <Box sx={{ minWidth: 92 }}>
          <Typography sx={{ fontSize: 22, fontWeight: 300, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>
            +{Math.round(hour)}
            <Box component="span" sx={{ fontSize: 13, color: 'text.secondary', ml: 0.5 }}>
              h
            </Box>
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
            {formatTime(at.toISOString())}
          </Typography>
        </Box>
        <Box sx={{ flexGrow: 1, minWidth: 120, px: 1 }}>
          <Slider
            size="small"
            min={0}
            max={MAX_HOUR}
            step={0.1}
            value={hour}
            onChange={(_, v) => {
              onPlaying(false)
              onHour(v as number)
            }}
            marks={[0, 12, 24, 36, 48].map((h) => ({ value: h, label: `+${h}h` }))}
            aria-label="Forecast hour after departure"
            valueLabelDisplay="off"
            sx={{
              color: '#eceef1',
              '& .MuiSlider-rail': { opacity: 0.18 },
              '& .MuiSlider-mark': { bgcolor: 'rgba(255,255,255,0.35)' },
              '& .MuiSlider-markLabel': { fontSize: 11, color: 'text.secondary' },
              '& .MuiSlider-thumb': { width: 14, height: 14, boxShadow: '0 0 0 6px rgba(255,255,255,0.12)' },
            }}
          />
        </Box>
      </Stack>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center', mt: 0.75, flexWrap: 'wrap', rowGap: 1 }}>
        <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && onMode(v)} aria-label="Heatmap layer">
          {(Object.keys(MODE_LABELS) as HeatmapMode[]).map((m) => (
            <ToggleButton key={m} value={m} sx={{ py: 0.25, px: 1.5, fontSize: 12.5 }}>
              {MODE_LABELS[m]}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Legend plan={plan} mode={mode} />
      </Stack>
    </Box>
  )
}

/** Advance the hour with requestAnimationFrame while playing. */
function usePlayback(playing: boolean, hour: number, onHour: (h: number) => void, onEnd: () => void) {
  const hourRef = useRef(hour)
  const cb = useRef({ onHour, onEnd })
  useEffect(() => {
    hourRef.current = hour
    cb.current = { onHour, onEnd }
  })

  useEffect(() => {
    if (!playing) return
    let frame = 0
    let last = performance.now()
    const tick = (now: number) => {
      const next = hourRef.current + ((now - last) / 1000) * HOURS_PER_SECOND
      last = now
      if (next >= MAX_HOUR) {
        cb.current.onHour(MAX_HOUR)
        cb.current.onEnd()
        return
      }
      cb.current.onHour(next)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])
}

function Legend({ plan, mode }: { plan: TripPlan; mode: HeatmapMode }) {
  const rule = mode === 'risk' ? null : plan.rules[mode]
  const labels = rule
    ? [`<${rule.bounds[0]}`, `${rule.bounds[0]}+`, `${rule.bounds[1]}+`, `${rule.bounds[2]}+`, `${rule.no_travel_inclusive ? '≥' : '>'}${rule.bounds[3]}`]
    : LEVELS
  return (
    <Stack direction="row" spacing={0} sx={{ alignItems: 'center', flexGrow: 1, minWidth: 260 }} aria-label="Legend">
      {LEVELS.map((lvl, i) => (
        <Box key={lvl} sx={{ flex: 1, textAlign: 'center' }}>
          <Box sx={{ height: 4, mx: '1px', borderRadius: 2, bgcolor: LEVEL_COLORS[lvl], opacity: i === 0 ? 0.5 : 1 }} />
          <Typography variant="caption" sx={{ fontSize: 10.5, lineHeight: 1.6, whiteSpace: 'nowrap' }} color="text.secondary">
            {labels[i]}
          </Typography>
        </Box>
      ))}
      {rule && (
        <Typography variant="caption" color="text.secondary" sx={{ ml: 1, whiteSpace: 'nowrap' }}>
          {rule.unit}
        </Typography>
      )}
    </Stack>
  )
}

function PlayIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
      <path d="M8 5v14l11-7z" fill="currentColor" />
    </svg>
  )
}

function PauseIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
      <path d="M6 5h4v14H6zM14 5h4v14h-4z" fill="currentColor" />
    </svg>
  )
}
