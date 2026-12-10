/**
 * Turns the coarse heatmap grid into a smooth, full-resolution field.
 *
 * Values are interpolated with Catmull-Rom, which passes exactly through every
 * cell's value: a lone No Travel cell still peaks at No Travel (a blur would
 * fade it to Moderate and understate the danger). The corridor edge is a
 * separate coverage field smoothed with a cubic B-spline, used only for
 * transparency, so the heatmap fades out softly instead of ending in steps.
 *
 * Both are separable (rows, then columns), with the tap positions and weights
 * computed once per grid, so a frame is a few multiply-adds per pixel.
 */

export interface Field {
  width: number
  height: number
}

interface Taps {
  idx: Int32Array // 4 source indices per output position
  w: Float32Array // 4 weights per output position
}

type Kernel = (f: number) => [number, number, number, number]

const catmullRom: Kernel = (f) => {
  const f2 = f * f
  const f3 = f2 * f
  return [(-f3 + 2 * f2 - f) / 2, (3 * f3 - 5 * f2 + 2) / 2, (-3 * f3 + 4 * f2 + f) / 2, (f3 - f2) / 2]
}

const bSpline: Kernel = (f) => {
  const f2 = f * f
  const f3 = f2 * f
  const g = 1 - f
  return [(g * g * g) / 6, (3 * f3 - 6 * f2 + 4) / 6, (-3 * f3 + 3 * f2 + 3 * f + 1) / 6, f3 / 6]
}

function taps(cells: number, out: number, kernel: Kernel): Taps {
  const idx = new Int32Array(out * 4)
  const w = new Float32Array(out * 4)
  const scale = cells / out
  for (let o = 0; o < out; o++) {
    const g = (o + 0.5) * scale - 0.5 // output pixel centre in cell coordinates
    const i = Math.floor(g)
    const k = kernel(g - i)
    for (let j = 0; j < 4; j++) {
      idx[o * 4 + j] = Math.min(Math.max(i - 1 + j, 0), cells - 1)
      w[o * 4 + j] = k[j]
    }
  }
  return { idx, w }
}

function resample(src: Float32Array, rows: number, cols: number, tx: Taps, ty: Taps, out: Field): Float32Array {
  const { width, height } = out
  const tmp = new Float32Array(rows * width)
  for (let r = 0; r < rows; r++) {
    const base = r * cols
    for (let x = 0; x < width; x++) {
      const t = x * 4
      tmp[r * width + x] =
        tx.w[t] * src[base + tx.idx[t]] +
        tx.w[t + 1] * src[base + tx.idx[t + 1]] +
        tx.w[t + 2] * src[base + tx.idx[t + 2]] +
        tx.w[t + 3] * src[base + tx.idx[t + 3]]
    }
  }
  const dst = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const t = y * 4
    const r0 = ty.idx[t] * width
    const r1 = ty.idx[t + 1] * width
    const r2 = ty.idx[t + 2] * width
    const r3 = ty.idx[t + 3] * width
    const w0 = ty.w[t]
    const w1 = ty.w[t + 1]
    const w2 = ty.w[t + 2]
    const w3 = ty.w[t + 3]
    for (let x = 0; x < width; x++) {
      dst[y * width + x] = w0 * tmp[r0 + x] + w1 * tmp[r1 + x] + w2 * tmp[r2 + x] + w3 * tmp[r3 + x]
    }
  }
  return dst
}

/** Fill cells outside the corridor from their neighbours, so interpolation
 * near the edge is not dragged towards zero (the edge fades via coverage). */
function fillGaps(values: Float32Array, known: Uint8Array, rows: number, cols: number): Float32Array {
  const v = Float32Array.from(values)
  let have = Uint8Array.from(known)
  for (let pass = 0; pass < rows + cols; pass++) {
    const next = Uint8Array.from(have)
    let changed = false
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c
        if (have[i]) continue
        let sum = 0
        let n = 0
        for (const [ok, j] of [
          [r > 0, i - cols],
          [r < rows - 1, i + cols],
          [c > 0, i - 1],
          [c < cols - 1, i + 1],
        ] as const) {
          if (ok && have[j]) {
            sum += v[j]
            n++
          }
        }
        if (n) {
          v[i] = sum / n
          next[i] = 1
          changed = true
        }
      }
    }
    have = next
    if (!changed) break
  }
  return v
}

export interface FieldBuilder {
  field: Field
  /** 0–1 per output pixel: how much of the corridor is here (time-invariant). */
  coverage: Float32Array
  /** Smooth risk index (0–4) per output pixel for one grid of cell values. */
  build: (cellValues: ArrayLike<number>) => Float32Array
}

/**
 * @param cells [row, col] of every cell that has data
 * @param maxSide longest side of the output field in pixels
 */
export function fieldBuilder(rows: number, cols: number, cells: [number, number][], maxSide = 480): FieldBuilder {
  const scale = Math.max(1, Math.floor(maxSide / Math.max(rows, cols)))
  const field = { width: cols * scale, height: rows * scale }
  const known = new Uint8Array(rows * cols)
  for (const [r, c] of cells) known[r * cols + c] = 1

  const cx = taps(cols, field.width, catmullRom)
  const cy = taps(rows, field.height, catmullRom)
  const bx = taps(cols, field.width, bSpline)
  const by = taps(rows, field.height, bSpline)
  const coverage = resample(Float32Array.from(known), rows, cols, bx, by, field)

  return {
    field,
    coverage,
    build(cellValues) {
      const grid = new Float32Array(rows * cols)
      cells.forEach(([r, c], i) => {
        const v = cellValues[i]
        grid[r * cols + c] = Number.isFinite(v) ? v : 0
      })
      const out = resample(fillGaps(grid, known, rows, cols), rows, cols, cx, cy, field)
      for (let i = 0; i < out.length; i++) out[i] = Math.min(4, Math.max(0, out[i])) // Catmull-Rom can overshoot
      return out
    },
  }
}

/** Smooth field per whole forecast hour, built on first use and cached. */
export function hourlyFrames(builder: FieldBuilder, series: number[][]): (hour: number) => Float32Array {
  const cache = new Map<number, Float32Array>()
  return (hour) => {
    let frame = cache.get(hour)
    if (!frame) {
      frame = builder.build(series.map((s) => s[hour]))
      cache.set(hour, frame)
    }
    return frame
  }
}
