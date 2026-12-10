import L from 'leaflet'
import { useEffect, useMemo, useRef } from 'react'
import { useMap } from 'react-leaflet'
import { fieldBuilder, hourlyFrames } from '../heatfield'
import { indexToRgba, riskIndex } from '../risk'
import type { Heatmap, HeatmapMode, TripPlan } from '../types'

/**
 * Weather heatmap along the corridor.
 *
 * The server sends a coarse grid (rows evenly spaced in Web Mercator, so it
 * maps straight onto the map). heatfield.ts interpolates it into a smooth
 * full-resolution field, once per forecast hour, which is painted into a
 * canvas that Leaflet positions and zooms like an image overlay. Moving the
 * slider blends two cached hours and repaints; nothing is fetched.
 */

interface Props {
  heatmap: Heatmap
  rules: TripPlan['rules']
  mode: HeatmapMode
  hour: number // fractional hours after departure, 0–48
}

// Colour lookup table over the risk index 0–4.
const LUT_SIZE = 1024
const LUT = (() => {
  const lut = new Uint8ClampedArray(LUT_SIZE * 4)
  for (let i = 0; i < LUT_SIZE; i++) lut.set(indexToRgba((i / (LUT_SIZE - 1)) * 4), i * 4)
  return lut
})()

// Coverage → opacity: a soft but short fade at the corridor edge.
function edge(coverage: number): number {
  const t = Math.min(1, Math.max(0, (coverage - 0.12) / 0.43))
  return t * t * (3 - 2 * t)
}

// An ImageOverlay whose element is a <canvas> we draw into, instead of an <img>.
const CanvasOverlay = L.ImageOverlay.extend({
  _initImage(this: L.ImageOverlay & { _image: HTMLElement; _url: unknown; options: L.ImageOverlayOptions }) {
    const el = (this._image = this._url as HTMLCanvasElement)
    el.classList.add('leaflet-image-layer')
    if ((this as unknown as { _zoomAnimated: boolean })._zoomAnimated) el.classList.add('leaflet-zoom-animated')
    el.style.pointerEvents = 'none'
  },
}) as unknown as new (canvas: HTMLCanvasElement, bounds: L.LatLngBoundsExpression, options?: L.ImageOverlayOptions) => L.ImageOverlay

export default function HeatmapLayer({ heatmap, rules, mode, hour }: Props) {
  const map = useMap()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const builder = useMemo(() => fieldBuilder(heatmap.rows, heatmap.cols, heatmap.cells), [heatmap])

  // One canvas + overlay per heatmap grid.
  useEffect(() => {
    const canvas = document.createElement('canvas')
    canvas.width = builder.field.width
    canvas.height = builder.field.height
    canvasRef.current = canvas
    const { south, west, north, east } = heatmap.bounds
    const pane = map.getPane('heatmap') ?? map.createPane('heatmap')
    pane.style.zIndex = '350' // above tiles (200), below routes (410+)
    const overlay = new CanvasOverlay(canvas, [[south, west], [north, east]], { opacity: 0.8, pane: 'heatmap' })
    overlay.addTo(map)
    return () => {
      overlay.remove()
      canvasRef.current = null
    }
  }, [map, heatmap, builder])

  // Each cell's continuous risk index per hour for the current mode.
  const indices = useMemo(() => {
    const values = heatmap.values[mode]
    if (mode === 'risk') return values
    const rule = rules[mode]
    return values.map((series) => series.map((v) => riskIndex(v, rule)))
  }, [heatmap, rules, mode])

  // Smooth fields, built lazily once per whole hour and reused.
  const frames = useMemo(() => hourlyFrames(builder, indices), [builder, indices])

  // Repaint when the hour or mode changes, blending the two neighbouring
  // forecast hours so dragging and playback look continuous.
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const h0 = Math.min(Math.floor(hour), heatmap.hours - 1)
    const h1 = Math.min(h0 + 1, heatmap.hours - 1)
    const t = hour - h0
    const f0 = frames(h0)
    const f1 = t > 0 ? frames(h1) : f0
    const { coverage } = builder
    const img = ctx.createImageData(canvas.width, canvas.height)
    const px = img.data
    for (let i = 0; i < f0.length; i++) {
      const a = edge(coverage[i])
      if (a === 0) continue
      const idx = f0[i] + (f1[i] - f0[i]) * t
      const k = ((idx / 4) * (LUT_SIZE - 1)) | 0
      const p = i * 4
      const l = k * 4
      px[p] = LUT[l]
      px[p + 1] = LUT[l + 1]
      px[p + 2] = LUT[l + 2]
      px[p + 3] = LUT[l + 3] * a
    }
    ctx.putImageData(img, 0, 0)
  }, [heatmap.hours, builder, frames, hour])

  return null
}
