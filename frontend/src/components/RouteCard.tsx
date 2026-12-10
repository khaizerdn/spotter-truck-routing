import { Box, ButtonBase, Stack, Tooltip, Typography } from '@mui/material'
import { memo } from 'react'
import { formatMiles, formatTime } from '../format'
import { LEVEL_COLORS, LEVELS } from '../risk'
import type { RouteOption } from '../types'
import RouteBadge from './RouteBadge'

interface Props {
  route: RouteOption
  selected: boolean
  onSelect: (id: string) => void
}

function RouteCard({ route, selected, onSelect }: Props) {
  const m = route.summary.miles_by_level
  const hours = Math.floor(route.duration_h)
  const mins = Math.round((route.duration_h - hours) * 60)
  return (
    <ButtonBase
      onClick={() => onSelect(route.id)}
      aria-pressed={selected}
      sx={{
        display: 'block',
        width: '100%',
        textAlign: 'left',
        p: 1.75,
        borderRadius: '16px',
        border: '1px solid',
        borderColor: selected ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.06)',
        background: selected
          ? 'linear-gradient(160deg, rgba(255,255,255,0.14), rgba(255,255,255,0.05))'
          : 'rgba(255,255,255,0.03)',
        transition: 'background 160ms, border-color 160ms',
        '&:hover': { borderColor: 'rgba(255,255,255,0.18)' },
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <RouteBadge id={route.id} active={selected} />
        <Typography sx={{ fontSize: 14, fontWeight: 500, flexGrow: 1 }}>{route.name}</Typography>
        {route.recommended ? (
          <Box
            component="span"
            sx={{
              fontSize: 11.5,
              fontWeight: 500,
              px: 1,
              py: 0.25,
              borderRadius: 999,
              color: '#0a0b0d',
              bgcolor: '#34d399',
            }}
          >
            Recommended
          </Box>
        ) : (
          <Typography variant="caption" color="text.secondary">
            #{route.rank}
          </Typography>
        )}
      </Stack>

      <Stack direction="row" sx={{ alignItems: 'baseline', mt: 1, gap: 0.5 }}>
        <Typography sx={{ fontSize: 30, fontWeight: 300, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>
          {hours}
          <Box component="span" sx={{ fontSize: 16, color: 'text.secondary', mx: 0.25 }}>
            h
          </Box>
          {mins.toString().padStart(2, '0')}
          <Box component="span" sx={{ fontSize: 16, color: 'text.secondary', ml: 0.25 }}>
            m
          </Box>
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ ml: 'auto', textAlign: 'right' }}>
          {formatMiles(route.distance_mi)}
          <br />
          arrives {formatTime(route.arrival)}
        </Typography>
      </Stack>

      <RiskBar miles={m} total={route.distance_mi} />

      <Stack direction="row" spacing={1.5} sx={{ flexWrap: 'wrap', rowGap: 0.25 }}>
        {m['No Travel'] > 0 && <Stat label="No Travel" mi={m['No Travel']} color={LEVEL_COLORS['No Travel']} />}
        <Stat label="Severe" mi={m.Severe} color={m.Severe > 0 ? LEVEL_COLORS.Severe : undefined} />
        <Stat label="High" mi={m.High} color={m.High > 0 ? LEVEL_COLORS.High : undefined} />
        <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto !important' }}>
          avg risk {route.summary.average_risk.toFixed(2)}
        </Typography>
      </Stack>
    </ButtonBase>
  )
}

function Stat({ label, mi, color }: { label: string; mi: number; color?: string }) {
  return (
    <Typography variant="caption" sx={{ color: color ?? 'text.secondary', fontWeight: color ? 500 : 400 }}>
      {label} {formatMiles(mi)}
    </Typography>
  )
}

function RiskBar({ miles, total }: { miles: RouteOption['summary']['miles_by_level']; total: number }) {
  return (
    <Stack
      direction="row"
      sx={{ height: 4, borderRadius: 2, overflow: 'hidden', my: 1.25, bgcolor: 'rgba(255,255,255,0.08)', gap: '2px' }}
      aria-label="Miles by risk level"
    >
      {LEVELS.map((lvl) =>
        miles[lvl] > 0 ? (
          <Tooltip key={lvl} title={`${lvl}: ${formatMiles(miles[lvl])}`}>
            <Box sx={{ width: `${(miles[lvl] / total) * 100}%`, bgcolor: LEVEL_COLORS[lvl], borderRadius: 2 }} />
          </Tooltip>
        ) : null,
      )}
    </Stack>
  )
}

export default memo(RouteCard)
