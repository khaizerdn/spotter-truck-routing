/**
 * Smoother zooming: map layers wait for zooming to end before doing any heavy work.
 *
 * Out of the box, Leaflet requests a fresh set of tiles at the start of every
 * zoom step and redraws the vector canvas at the end of it, so a quick burst of
 * scroll-wheel ticks loads and discards several tile sets and redraws the routes
 * several times. The layers below keep scaling what is already on screen while
 * the user zooms, and load tiles / redraw once, SETTLE_MS after the last zoom
 * step has finished (button zooms), or once a smooth wheel zoom ends
 * (smoothZoom.ts). Panning is unchanged.
 *
 * This overrides internal Leaflet 1.9 methods (GridLayer _animateZoom,
 * _resetView, _onMoveEnd; Canvas _onAnimZoom, _onZoomEnd, _update).
 * Re-check them when upgrading Leaflet.
 */
import { createElementObject, createTileLayerComponent, updateGridLayer, withPane } from '@react-leaflet/core'
import type { TileLayerProps } from 'react-leaflet'
import L from 'leaflet'

/** Quiet time after the last zoom step ends before tiles load and routes redraw. */
export const SETTLE_MS = 250

type Timer = ReturnType<typeof setTimeout> | undefined

/** Restartable timer: `fire` runs once, `ms` after the last call to `restart`. */
interface Settling {
  _map?: L.Map & { _smoothZooming?: boolean }
  _settle?: Timer
}

function restart(layer: Settling, fire: () => void) {
  clearTimeout(layer._settle)
  layer._settle = setTimeout(() => {
    const map = layer._map as (L.Map & { _animatingZoom?: boolean }) | undefined
    // A zoom step is still animating (it lasts about as long as SETTLE_MS): wait again.
    if (map?._animatingZoom) return restart(layer, fire)
    layer._settle = undefined
    if (map) fire()
  }, SETTLE_MS)
}

function cancel(layer: Settling) {
  clearTimeout(layer._settle)
  layer._settle = undefined
}

// ---- Tiles -----------------------------------------------------------------

interface GridInternals extends Settling {
  _setZoomTransforms(center: L.LatLng, zoom: number): void
  _resetView(e?: unknown): void
  _onMoveEnd(): void
}

const gridProto = L.TileLayer.prototype as unknown as GridInternals & L.TileLayer

const SettledTileLayerClass = L.TileLayer.extend({
  /** A zoom step starts: scale the tiles we already have; load nothing yet. */
  _animateZoom(this: GridInternals, e: L.ZoomAnimEvent) {
    this._setZoomTransforms(e.center, e.zoom)
    restart(this, () => gridProto._resetView.call(this))
  },

  /** A zoom step ends: keep scaling, and restart the wait from now. */
  _resetView(this: GridInternals, e?: unknown) {
    if (this._settle && this._map) {
      this._setZoomTransforms(this._map.getCenter(), this._map.getZoom())
      restart(this, () => gridProto._resetView.call(this))
      return
    }
    gridProto._resetView.call(this, e)
  },

  /**
   * Skip tile loads while zooming: the moveend after each zoom step, and the
   * throttled loads Leaflet runs on every move during a smooth wheel zoom.
   */
  _onMoveEnd(this: GridInternals) {
    if (!this._settle && !this._map?._smoothZooming) gridProto._onMoveEnd.call(this)
  },

  onRemove(this: GridInternals, map: L.Map) {
    cancel(this)
    return gridProto.onRemove.call(this as unknown as L.TileLayer, map)
  },
}) as unknown as new (url: string, options?: L.TileLayerOptions) => L.TileLayer

/** Drop-in replacement for react-leaflet's TileLayer, built the same way. */
export const SettledTileLayer = createTileLayerComponent<L.TileLayer, TileLayerProps>(
  function createTileLayer({ url, ...options }, context) {
    return createElementObject(new SettledTileLayerClass(url, withPane(options, context)), context)
  },
  function updateTileLayer(layer, props, prevProps) {
    updateGridLayer(layer, props, prevProps)
    if (props.url != null && props.url !== prevProps.url) layer.setUrl(props.url)
  },
)

// ---- Vector canvas ---------------------------------------------------------

interface CanvasInternals extends Settling {
  _onAnimZoom(e: L.ZoomAnimEvent): void
  _onZoomEnd(): void
  _update(): void
}

const canvasProto = L.Canvas.prototype as unknown as CanvasInternals & L.Canvas

function redraw(canvas: CanvasInternals) {
  canvasProto._onZoomEnd.call(canvas) // re-project every route for the new zoom
  canvasProto._update.call(canvas) // then repaint once
}

const SettledCanvasClass = L.Canvas.extend({
  /** A zoom step starts: Leaflet scales the existing bitmap with CSS; defer the redraw. */
  _onAnimZoom(this: CanvasInternals, e: L.ZoomAnimEvent) {
    canvasProto._onAnimZoom.call(this, e)
    restart(this, () => redraw(this))
  },

  /** A zoom step ends: restart the wait from now instead of redrawing. */
  _onZoomEnd(this: CanvasInternals) {
    if (this._settle) restart(this, () => redraw(this))
    else canvasProto._onZoomEnd.call(this)
  },

  _update(this: CanvasInternals) {
    if (!this._settle) canvasProto._update.call(this)
  },

  onRemove(this: CanvasInternals) {
    cancel(this)
    return canvasProto.onRemove.call(this as unknown as L.Canvas, this._map as L.Map)
  },
}) as unknown as new (options?: L.RendererOptions) => L.Canvas

/** One shared canvas for all routes, checkpoints and pins, redrawn once per zoom burst. */
export function settledCanvas(): L.Canvas {
  // A few extra pixels of hit area so the small checkpoint beads are easy to click.
  return new SettledCanvasClass({ tolerance: 5 })
}
