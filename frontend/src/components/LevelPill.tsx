import { Box } from '@mui/material'
import { LEVEL_COLORS } from '../risk'
import type { LevelName } from '../types'

/** A risk level as a tinted pill with a coloured dot. */
export default function LevelPill({ level, size = 'small' }: { level: LevelName; size?: 'small' | 'medium' }) {
  const color = LEVEL_COLORS[level]
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        px: size === 'small' ? 1 : 1.25,
        py: size === 'small' ? 0.25 : 0.5,
        borderRadius: 999,
        fontSize: size === 'small' ? 12 : 13,
        fontWeight: 500,
        whiteSpace: 'nowrap',
        color,
        bgcolor: `${color}1f`, // ~12% tint
        border: `1px solid ${color}40`,
      }}
    >
      <Box component="span" sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: color }} />
      {level}
    </Box>
  )
}
