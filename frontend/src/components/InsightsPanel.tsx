import { Box, ButtonBase, Stack, Typography } from '@mui/material'
import { formatDuration, formatMiles, formatTime } from '../format'
import { LEVEL_COLORS, LEVELS } from '../risk'
import { tile } from '../theme'
import type { Checkpoint, RouteOption, TripPlan } from '../types'
import LevelPill from './LevelPill'
import RouteBadge from './RouteBadge'

interface Props {
  plan: TripPlan
  route: RouteOption
  onFocus: (cp: Checkpoint) => void
}

/** Right-hand panel: the selected route at a glance and its weather alerts. */
export default function InsightsPanel({ plan, route, onFocus }: Props) {
  const recommended = plan.routes.find((r) => r.id === plan.recommendation.route_id)
  const alerts = route.checkpoints
    .filter((cp) => cp.level !== 'Low')
    .sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level) || a.mile - b.mile)

  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="overline" color="text.secondary">
          Selected route
        </Typography>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mt: 0.25 }}>
          <RouteBadge id={route.id} active />
          <Typography sx={{ fontSize: 18, fontWeight: 500, flexGrow: 1 }}>{route.name}</Typography>
          <LevelPill level={route.summary.worst_level} size="medium" />
        </Stack>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mt: 1.5 }}>
          <Metric label="Drive time" value={formatDuration(route.duration_h)} />
          <Metric label="Distance" value={formatMiles(route.distance_mi)} />
          <Metric label="Arrives" value={formatTime(route.arrival)} />
          <Metric label="Checkpoints" value={`${route.checkpoints.length} · ${plan.spacing_mi} mi`} />
        </Box>
      </Box>

      {recommended && (
        <Notice color={LEVEL_COLORS.Low} title={route.recommended ? 'Why this route' : `Recommended: ${recommended.name}`}>
          {plan.recommendation.reason}
        </Notice>
      )}
      {plan.warnings.map((w) => (
        <Notice key={w} color={LEVEL_COLORS.Severe} title="Warning">
          {w}
        </Notice>
      ))}

      <Box>
        <Stack direction="row" sx={{ alignItems: 'baseline', mb: 1 }}>
          <Typography variant="overline" color="text.secondary" sx={{ flexGrow: 1 }}>
            Weather alerts
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {alerts.length || 'none'}
          </Typography>
        </Stack>
        {alerts.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            Every checkpoint on this route is Low risk at its arrival time.
          </Typography>
        ) : (
          <Stack spacing={0.75}>
            {alerts.map((cp) => (
              <AlertRow key={cp.index} cp={cp} onClick={() => onFocus(cp)} />
            ))}
          </Stack>
        )}
      </Box>
    </Stack>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Box sx={{ ...tile, px: 1.5, py: 1 }}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography sx={{ fontSize: 15, fontWeight: 400, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
    </Box>
  )
}

function Notice({ color, title, children }: { color: string; title: string; children: React.ReactNode }) {
  return (
    <Box sx={{ borderRadius: '14px', px: 1.5, py: 1.25, bgcolor: `${color}14`, border: `1px solid ${color}33` }}>
      <Typography variant="caption" sx={{ color, fontWeight: 600, display: 'block', mb: 0.25 }}>
        {title}
      </Typography>
      <Typography variant="body2" sx={{ color: 'text.primary', lineHeight: 1.45 }}>
        {children}
      </Typography>
    </Box>
  )
}

function AlertRow({ cp, onClick }: { cp: Checkpoint; onClick: () => void }) {
  const color = LEVEL_COLORS[cp.level]
  const w = cp.weather
  const detail =
    cp.factor === 'rain'
      ? `Rain ${w.rain_in_hr} in/hr`
      : cp.factor === 'snow'
        ? `Snow ${w.snow_in_hr} in/hr`
        : `Gusts ${Math.round(w.gust_mph)} mph`
  return (
    <ButtonBase
      onClick={onClick}
      sx={{
        ...tile,
        display: 'flex',
        alignItems: 'stretch',
        textAlign: 'left',
        width: '100%',
        overflow: 'hidden',
        '&:hover': { bgcolor: 'rgba(255,255,255,0.08)' },
      }}
    >
      <Box sx={{ width: 3, bgcolor: color, flexShrink: 0 }} />
      <Box sx={{ px: 1.5, py: 1, flexGrow: 1, minWidth: 0 }}>
        <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 500, flexGrow: 1 }}>Mile {Math.round(cp.mile)}</Typography>
          <Typography variant="caption" sx={{ color, fontWeight: 500 }}>
            {cp.level}
          </Typography>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {detail}
          {cp.load_rule ? ' + load rule' : ''} · ETA {formatTime(cp.eta)}
        </Typography>
      </Box>
    </ButtonBase>
  )
}
