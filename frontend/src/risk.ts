import type { HeatmapMode, LevelName, ScaleRule } from './types'

export const LEVELS: LevelName[] = ['Low', 'Moderate', 'High', 'Severe', 'No Travel']

// Tuned to read on a dark map.
export const LEVEL_COLORS: Record<LevelName, string> = {
  Low: '#34d399',
  Moderate: '#facc15',
  High: '#fb923c',
  Severe: '#f43f5e',
  'No Travel': '#a855f7',
}

const RGB: [number, number, number][] = LEVELS.map((l) => hexToRgb(LEVEL_COLORS[l]))

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/**
 * Continuous risk index 0–4 for a raw value: the integer part is the level,
 * the fraction is how far it is through that level's band. The index crosses
 * each whole number exactly at the brief's thresholds.
 */
export function riskIndex(value: number, rule: ScaleRule): number {
  const [m, h, s, n] = rule.bounds
  const edges = [0, m, h, s, n]
  if (value >= n) return 4
  for (let i = 4; i >= 1; i--) {
    if (value >= edges[i - 1] && value < edges[i]) {
      const lo = edges[i - 1]
      return i - 1 + (value - lo) / (edges[i] - lo)
    }
  }
  return 0
}

/**
 * RGBA for a continuous index. Calm air is nearly transparent so the map stays
 * readable; colour and opacity build up as conditions approach each threshold.
 */
export function indexToRgba(index: number): [number, number, number, number] {
  const i = Math.min(Math.max(index, 0), 4)
  const lo = Math.floor(i)
  const hi = Math.min(lo + 1, 4)
  const t = i - lo
  const [r1, g1, b1] = RGB[lo]
  const [r2, g2, b2] = RGB[hi]
  const alpha = i < 1 ? 20 + i * 150 : Math.min(215, 170 + (i - 1) * 20)
  return [r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t, alpha]
}

export const MODE_LABELS: Record<HeatmapMode, string> = {
  risk: 'Risk',
  wind: 'Wind gusts',
  rain: 'Rain',
  snow: 'Snow',
}

export function factorLabel(factor: string): string {
  return factor === 'wind' ? 'wind gusts' : factor
}
