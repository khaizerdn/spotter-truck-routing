import { createTheme } from '@mui/material'

/** Dark translucent panel used by every floating panel. */
export const glass = {
  // Solid-ish fill, no backdrop blur: a blur over a moving map re-renders every frame.
  bgcolor: 'rgba(16, 17, 20, 0.9)',
  border: '1px solid rgba(255, 255, 255, 0.08)',
  borderRadius: '20px',
  boxShadow: '0 12px 40px rgba(0, 0, 0, 0.45)',
} as const

/** A slightly lighter tile inside a glass panel. */
export const tile = {
  bgcolor: 'rgba(255, 255, 255, 0.04)',
  border: '1px solid rgba(255, 255, 255, 0.06)',
  borderRadius: '16px',
} as const

export const theme = createTheme({
  palette: {
    mode: 'dark',
    background: { default: '#0a0b0d', paper: '#16171a' },
    primary: { main: '#eceef1', contrastText: '#0a0b0d' },
    success: { main: '#34d399' },
    warning: { main: '#fbbf24' },
    error: { main: '#f87171' },
    text: { primary: '#eceef1', secondary: 'rgba(236, 238, 241, 0.55)' },
    divider: 'rgba(255, 255, 255, 0.08)',
  },
  typography: {
    fontFamily: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif',
    button: { textTransform: 'none', fontWeight: 500 },
    overline: { letterSpacing: '0.08em', fontWeight: 500, fontSize: 11 },
  },
  shape: { borderRadius: 12 },
  components: {
    MuiButton: {
      styleOverrides: {
        root: {
          borderRadius: 999,
          boxShadow: 'none',
          '&:hover': { boxShadow: 'none' },
          '&.MuiButton-contained.Mui-disabled': { backgroundColor: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.4)' },
        },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: 12,
          backgroundColor: 'rgba(255,255,255,0.04)',
          '& .MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,255,255,0.08)' },
          '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,255,255,0.2)' },
          '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,255,255,0.45)', borderWidth: 1 },
        },
        input: { colorScheme: 'dark' }, // dark native date picker
      },
    },
    MuiInputLabel: { styleOverrides: { root: { color: 'rgba(236,238,241,0.55)' } } },
    MuiToggleButtonGroup: {
      styleOverrides: {
        root: { backgroundColor: 'rgba(255,255,255,0.04)', borderRadius: 999, padding: 3, gap: 2 },
        grouped: { border: 0, borderRadius: '999px !important', margin: 0 },
      },
    },
    MuiToggleButton: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          color: 'rgba(236,238,241,0.6)',
          '&.Mui-selected': { backgroundColor: '#eceef1', color: '#0a0b0d' },
          '&.Mui-selected:hover': { backgroundColor: '#ffffff' },
        },
      },
    },
    MuiAutocomplete: {
      styleOverrides: {
        paper: {
          backgroundColor: '#1a1b1f',
          border: '1px solid rgba(255,255,255,0.08)',
          borderRadius: 14,
          marginTop: 6,
        },
      },
    },
    MuiAlert: { styleOverrides: { root: { borderRadius: 14 } } },
    MuiTooltip: { styleOverrides: { tooltip: { backgroundColor: '#1f2024', fontSize: 12 } } },
    MuiLinearProgress: {
      styleOverrides: { root: { height: 2, backgroundColor: 'transparent' }, bar: { backgroundColor: '#eceef1' } },
    },
  },
})
