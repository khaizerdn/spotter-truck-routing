import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In development, /api calls go to the Django server on :8010.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:8010',
    },
  },
})
