import { Box, Button, InputAdornment, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import type { FormEvent } from 'react'
import { type FormState, formErrors, MAX_LOAD_LB } from '../form'
import type { TripInput } from '../types'
import PlaceAutocomplete from './PlaceAutocomplete'

interface Props {
  value: FormState
  onChange: (next: FormState) => void
  onSubmit: () => void
  onSpacingChange: (spacing: TripInput['spacing_mi']) => void
  loading: boolean
}

export default function TripForm({ value, onChange, onSubmit, onSpacingChange, loading }: Props) {
  const set = <K extends keyof FormState>(key: K, v: FormState[K]) => onChange({ ...value, [key]: v })
  const error = formErrors(value)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!error) onSubmit()
  }

  return (
    <Stack component="form" spacing={2} onSubmit={submit} noValidate>
      <PlaceAutocomplete label="Origin" value={value.origin} onChange={(p) => set('origin', p)} />
      <PlaceAutocomplete label="Destination" value={value.destination} onChange={(p) => set('destination', p)} />
      <TextField
        label="Departure"
        type="datetime-local"
        size="small"
        required
        fullWidth
        value={value.departureLocal}
        onChange={(e) => set('departureLocal', e.target.value)}
        slotProps={{ inputLabel: { shrink: true } }}
      />
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-end' }}>
        <TextField
          label="Load weight"
          type="number"
          size="small"
          required
          value={value.loadLb}
          onChange={(e) => set('loadLb', e.target.value)}
          sx={{ flex: 1, minWidth: 0 }}
          slotProps={{
            htmlInput: { min: 0, max: MAX_LOAD_LB, step: 1000 },
            input: { endAdornment: <InputAdornment position="end">lb</InputAdornment> },
          }}
        />
        <Box sx={{ flexShrink: 0 }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5, ml: 1 }}>
            Checkpoint every
          </Typography>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={value.spacing}
            onChange={(_, v) => v && onSpacingChange(v)}
            aria-label="Checkpoint spacing"
          >
            {[10, 25, 50].map((mi) => (
              <ToggleButton key={mi} value={mi} sx={{ px: 1.25, py: 0.5, whiteSpace: 'nowrap', fontSize: 13 }}>
                {mi} mi
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Box>
      </Stack>
      <Button type="submit" variant="contained" size="large" disabled={!!error || loading}>
        {loading ? 'Planning routes…' : 'Plan routes'}
      </Button>
    </Stack>
  )
}
