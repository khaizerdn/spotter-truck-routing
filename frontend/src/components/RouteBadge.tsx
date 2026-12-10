import { Box } from '@mui/material'

/** The route's letter in a small circle, matching its label pill on the map. */
export default function RouteBadge({ id, active }: { id: string; active?: boolean }) {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        display: 'inline-grid',
        placeItems: 'center',
        width: 22,
        height: 22,
        flexShrink: 0,
        borderRadius: '50%',
        fontSize: 11.5,
        fontWeight: 600,
        bgcolor: active ? '#f5f6f7' : 'rgba(255,255,255,0.12)',
        color: active ? '#0a0b0d' : 'text.primary',
      }}
    >
      {id}
    </Box>
  )
}
