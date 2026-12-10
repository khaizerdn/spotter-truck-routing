/**
 * Continuous scroll-wheel / trackpad zoom, like Google Maps.
 *
 * Leaflet's own wheel zoom jumps in fixed animated steps. Here every wheel
 * event moves a target zoom level, and each animation frame eases the map
 * toward it around the cursor. Each frame only re-positions what is already on
 * screen (Leaflet's pinch-zoom path: tiles and the route canvas are scaled with
 * CSS). When the wheel has been quiet for a moment and the target is reached,
 * one normal zoom update follows: sharp tiles load and the routes redraw once.
 *
 * Uses Leaflet 1.9 internals (_moveStart, _move, _moveEnd) the same way its
 * TouchZoom handler does; re-check them when upgrading Leaflet.
 */
import L from 'leaflet'

/** Zoom levels per pixel of wheel scroll. A mouse notch (~100 px) is about 0.8 levels. */
const ZOOM_PER_PX = 1 / 120
/** Trackpad pinch sends small deltas with ctrlKey set; scale them up to feel natural. */
const PINCH_BOOST = 5
/** Cap per event so one hard fling can't jump several levels at once. */
const MAX_PX = 240
/** Fraction of the remaining distance covered per 60 fps frame. */
const EASE = 0.22
/** The gesture ends once the wheel has been quiet this long and the target is reached. */
const IDLE_MS = 180

interface MapInternals {
  _moveStart(zoomChanged: boolean, noMoveStart: boolean): void
  _move(center: L.LatLng, zoom: number, data?: object): void
  _moveEnd(zoomChanged: boolean): void
  _animatingZoom?: boolean
  /** Read by settle.ts so tile layers skip their throttled loads mid-zoom. */
  _smoothZooming?: boolean
}

/**
 * Scroll distance in pixels, positive when zooming in. Uses the raw deltaY:
 * Leaflet's getWheelDelta divides it by a platform factor (6 on macOS) that
 * only works together with its own snapping.
 */
function wheelPixels(e: WheelEvent): number {
  const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? window.innerHeight : 1 // lines / pages
  const px = -e.deltaY * unit * (e.ctrlKey ? PINCH_BOOST : 1)
  return Math.max(-MAX_PX, Math.min(MAX_PX, px))
}

/** Attach smooth wheel zoom to a map (its built-in scrollWheelZoom must be off). Returns a cleanup. */
export function enableSmoothWheelZoom(map: L.Map): () => void {
  const m = map as L.Map & MapInternals
  const container = map.getContainer()

  let active = false
  let goal = 0
  let frame = 0
  let lastFrame = 0
  let lastWheel = 0
  let anchorPoint = L.point(0, 0) // cursor position in the container
  let anchorLatLng = L.latLng(0, 0) // the place under the cursor, kept fixed while zooming

  /** Map center that keeps anchorLatLng under anchorPoint at the given zoom. */
  function centerFor(zoom: number): L.LatLng {
    const half = map.getSize().divideBy(2)
    const anchorPx = map.project(anchorLatLng, zoom)
    return map.unproject(anchorPx.subtract(anchorPoint.subtract(half)), zoom)
  }

  function step(now: number) {
    const dt = Math.min(now - lastFrame, 100)
    lastFrame = now
    const zoom = map.getZoom()
    const k = 1 - Math.pow(1 - EASE, dt / 16.7) // same feel at 60 and 120 Hz
    let next = zoom + (goal - zoom) * k
    if (Math.abs(goal - next) < 0.002) next = goal

    // pinch: true makes layers only re-position (no tile loads, no canvas redraw).
    if (next !== zoom) m._move(centerFor(next), next, { pinch: true, round: false })

    if (next === goal && now - lastWheel > IDLE_MS) {
      finish()
      return
    }
    frame = requestAnimationFrame(step)
  }

  function finish() {
    active = false
    m._smoothZooming = false
    // One ordinary zoom update: tiles load for the new level, overlays re-position.
    m.fire('zoom')
    m._moveEnd(true) // zoomend + moveend: the route canvas re-projects and redraws once
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (m._animatingZoom) return // a button zoom is mid-animation; let it finish

    const px = wheelPixels(e)
    if (!px) return

    if (!active) {
      active = true
      m._smoothZooming = true
      map.stop() // cancel pan inertia or a flyTo
      goal = map.getZoom()
      m._moveStart(true, false)
      lastFrame = performance.now()
      frame = requestAnimationFrame(step)
    }
    goal = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), goal + px * ZOOM_PER_PX))
    anchorPoint = map.mouseEventToContainerPoint(e as unknown as MouseEvent)
    anchorLatLng = map.containerPointToLatLng(anchorPoint)
    lastWheel = performance.now()
  }

  container.addEventListener('wheel', onWheel, { passive: false })
  return () => {
    container.removeEventListener('wheel', onWheel)
    cancelAnimationFrame(frame)
    if (active) finish()
  }
}
