import { Autocomplete, CircularProgress, TextField } from '@mui/material'
import { useEffect, useState } from 'react'
import { searchPlaces } from '../api'
import type { Place } from '../types'

interface Props {
  label: string
  value: Place | null
  onChange: (place: Place | null) => void
}

const DEBOUNCE_MS = 300

export default function PlaceAutocomplete({ label, value, onChange }: Props) {
  const [input, setInput] = useState('')
  const [options, setOptions] = useState<Place[]>([])
  const [loading, setLoading] = useState(false)

  const q = input.trim()
  const searching = q.length >= 3 && q !== value?.label
  const shown = searching ? options : value ? [value] : []

  useEffect(() => {
    if (!searching) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      setLoading(true)
      searchPlaces(q, ctrl.signal)
        .then(setOptions)
        .catch(() => setOptions([]))
        .finally(() => setLoading(false))
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [q, searching])

  return (
    <Autocomplete
      value={value}
      options={shown}
      onChange={(_, v) => onChange(v)}
      onInputChange={(_, v) => setInput(v)}
      getOptionLabel={(p) => p.label}
      isOptionEqualToValue={(a, b) => a.lat === b.lat && a.lon === b.lon}
      filterOptions={(x) => x} // the server already filtered
      loading={loading}
      noOptionsText={q.length < 3 ? 'Type at least 3 letters' : 'No places found'}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          size="small"
          required
          slotProps={{
            ...params.slotProps,
            input: {
              ...params.slotProps.input,
              endAdornment: (
                <>
                  {loading ? <CircularProgress color="inherit" size={16} /> : null}
                  {params.slotProps.input.endAdornment}
                </>
              ),
            },
          }}
        />
      )}
    />
  )
}
