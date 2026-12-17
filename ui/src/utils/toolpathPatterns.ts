/**
 * Facing toolpath pattern algorithms (rectilinear, zigzag, spiral).
 * Public entry: toolpath.ts
 *
 * Checked by simulating the finished G-code: ui/scripts/stock-prep-gcode-tests.ts
 */

import type { CuttingParameters, StockGeometry, ToolpathGenerationParams, ToolpathPoint } from './toolpathTypes'

interface XY {
  x: number
  y: number
}

interface Segment {
  a: XY
  b: XY
}

/**
 * With "clear stock exit", how far the tool's edge goes past the stock at least (mm). Without it,
 * stock a little bigger than the size entered was left with a strip along one edge.
 */
const EXIT_CLEARANCE = 1

/** Points closer than this are the same point. An arc that short would be read as a full circle. */
const SAME_POINT = 1e-3

/** Distance between passes. Stepover is a percentage of the tool's diameter. */
export function calculateEffectiveCuttingWidth(toolRadius: number, stepover: number): number {
  return toolRadius * 2 * (stepover / 100)
}

/**
 * Offset from the WCS origin (0,0) to the stock's front-left corner.
 */
export function calculateOriginOffset(stockX: number, stockY: number, originPosition: string): XY {
  const [yPos, xPos] = originPosition.split('-')
  const share = (pos: string, far: string) => (pos === 'center' ? 0.5 : pos === far ? 1 : 0)
  // `|| 0` turns -0 into 0
  return { x: -stockX * share(xPos, 'right') || 0, y: -stockY * share(yPos, 'back') || 0 }
}

/** Clip a segment to a rectangle (Liang-Barsky). Null when it lies completely outside. */
export function clipLineToRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number
): { x1: number; y1: number; x2: number; y2: number } | null {
  const dx = x2 - x1
  const dy = y2 - y1
  let t0 = 0
  let t1 = 1
  const p = [-dx, dx, -dy, dy]
  const q = [x1 - xMin, xMax - x1, y1 - yMin, yMax - y1]
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null // Parallel and outside
      continue
    }
    const r = q[i] / p[i]
    if (p[i] < 0) {
      if (r > t1) return null
      if (r > t0) t0 = r
    } else {
      if (r < t0) return null
      if (r < t1) t1 = r
    }
  }
  return { x1: x1 + t0 * dx, y1: y1 + t0 * dy, x2: x1 + t1 * dx, y2: y1 + t1 * dy }
}

/** The stock, and the region the tool's centre may move in: past its edges, or a radius inside them. */
interface Face {
  centre: XY
  /** Radius of the circle around the whole stock */
  stockRadius: number
  /** Region edge minus stock edge: positive when the tool exits the stock */
  margin: number
  /** Extent to cut along a unit vector when the tool exits the stock: the stock and EXIT_CLEARANCE */
  cutSpan(n: XY): [number, number]
  /** Extent of the tool-centre region along a unit vector */
  regionSpan(n: XY): [number, number]
  /** The part of a segment inside the tool-centre region */
  clip(a: XY, b: XY): Segment | null
  /** Set for round stock: passes are joined with arcs of this radius around `centre` */
  arcRadius: number | null
}

function buildFace(stock: StockGeometry, cutting: CuttingParameters): Face {
  const margin = cutting.clearStockExit ? cutting.toolRadius + EXIT_CLEARANCE : -cutting.toolRadius

  if (stock.shape === 'circular') {
    const stockRadius = (stock.diameter || 0) / 2
    const r = stockRadius + margin
    return {
      centre: { x: 0, y: 0 },
      stockRadius,
      margin,
      cutSpan: () => [-stockRadius - EXIT_CLEARANCE, stockRadius + EXIT_CLEARANCE],
      regionSpan: () => [-r, r],
      clip(a, b) {
        const dx = b.x - a.x
        const dy = b.y - a.y
        const len = Math.hypot(dx, dy)
        if (len === 0) return Math.hypot(a.x, a.y) <= r ? { a, b } : null
        const ux = dx / len
        const uy = dy / len
        const along = -(a.x * ux + a.y * uy)
        const away = Math.abs(a.x * uy - a.y * ux)
        if (away > r + SAME_POINT) return null
        const half = Math.sqrt(Math.max(0, r * r - away * away))
        const t0 = Math.max(0, along - half)
        const t1 = Math.min(len, along + half)
        if (t0 > t1) return null
        return { a: { x: a.x + ux * t0, y: a.y + uy * t0 }, b: { x: a.x + ux * t1, y: a.y + uy * t1 } }
      },
      arcRadius: r
    }
  }

  const w = stock.x || 0
  const h = stock.y || 0
  const o = calculateOriginOffset(w, h, stock.originPosition)
  const span = (n: XY, m: number): [number, number] => {
    const mid = n.x * (o.x + w / 2) + n.y * (o.y + h / 2)
    const half = Math.abs(n.x) * (w / 2 + m) + Math.abs(n.y) * (h / 2 + m)
    return [mid - half, mid + half]
  }
  return {
    centre: { x: o.x + w / 2, y: o.y + h / 2 },
    stockRadius: Math.hypot(w, h) / 2,
    margin,
    cutSpan: (n) => span(n, EXIT_CLEARANCE),
    regionSpan: (n) => span(n, margin),
    clip(a, b) {
      const c = clipLineToRect(
        a.x, a.y, b.x, b.y,
        o.x - margin, o.y - margin, o.x + w + margin, o.y + h + margin
      )
      return c && { a: { x: c.x1, y: c.y1 }, b: { x: c.x2, y: c.y2 } }
    },
    arcRadius: null
  }
}

/**
 * Positions of the passes across the stock.
 * `shift` moves them sideways (the finishing pass uses it) without leaving anything uncut.
 */
function passPositions(face: Face, n: XY, cutting: CuttingParameters, shift: number): number[] {
  const R = cutting.toolRadius
  const step = calculateEffectiveCuttingWidth(R, cutting.stepover)
  const s = ((shift % step) + step) % step
  const out: number[] = []

  if (cutting.clearStockExit) {
    // Every pass takes one stepover, the first included, until the tool covers the far edge
    const [near, far] = face.cutSpan(n)
    let t = near - R + step - s
    out.push(t)
    while (t + R < far - SAME_POINT) {
      t += step
      out.push(t)
    }
    return out
  }

  // Stay inside: a pass along each edge, and the rest between them
  const [first, last] = face.regionSpan(n)
  out.push(first + SAME_POINT / 10)
  for (let t = first + (s > 0 ? s : step); t < last - SAME_POINT; t += step) out.push(t)
  if (last - first > SAME_POINT) out.push(last - SAME_POINT / 10)
  return out
}

/** Straight passes across the stock, in cutting order. */
function straightPasses(
  params: ToolpathGenerationParams,
  face: Face,
  shift: number,
  alternate: boolean
): Segment[] {
  const angle = (params.pattern.angle * Math.PI) / 180
  const d = { x: Math.cos(angle), y: Math.sin(angle) }
  const n = { x: -d.y, y: d.x }
  const reach = face.stockRadius + Math.abs(face.margin) * 2 + 1
  const mid = n.x * face.centre.x + n.y * face.centre.y
  // The passes step towards n, so that's the side the material is on. Climb milling with a
  // clockwise spindle (M3) needs it on the tool's right, which means travelling along -d.
  const climb = params.pattern.millingDirection === 'climb'

  const passes: Segment[] = []
  passPositions(face, n, params.cutting, shift).forEach((t, i) => {
    const c = { x: face.centre.x + n.x * (t - mid), y: face.centre.y + n.y * (t - mid) }
    const seg = face.clip(
      { x: c.x - d.x * reach, y: c.y - d.y * reach },
      { x: c.x + d.x * reach, y: c.y + d.y * reach }
    )
    if (!seg) return
    const backwards = alternate && i % 2 === 1 ? !climb : climb
    passes.push(backwards ? { a: seg.b, b: seg.a } : seg)
  })
  return passes
}

/** Move builders for one Z level. Rapids are at the safe height above the stock top, except `rapidTo`. */
function levelMoves(params: ToolpathGenerationParams, depth: number) {
  const { cutting, feeds } = params
  const safeZ = cutting.zOffset + cutting.safeZHeight
  const points: ToolpathPoint[] = []
  let at: XY = { x: 0, y: 0 }
  const add = (p: XY, z: number, feedRate: number, type: ToolpathPoint['type'], arc = {}) => {
    points.push({ x: p.x, y: p.y, z, feedRate, type, ...arc })
    at = p
  }
  return {
    points,
    plungeAt(p: XY) {
      add(p, safeZ, 0, 'rapid')
      add(p, depth, feeds.z, 'linear')
    },
    cutTo: (p: XY) => add(p, depth, feeds.xy, 'linear'),
    /** Without lifting: only for a move that's clear of the stock */
    rapidTo: (p: XY) => add(p, depth, 0, 'rapid'),
    arcTo(p: XY, centre: XY) {
      const cross = (at.x - centre.x) * (p.y - centre.y) - (at.y - centre.y) * (p.x - centre.x)
      add(p, depth, feeds.xy, 'arc', { i: centre.x - at.x, j: centre.y - at.y, clockwise: cross < 0 })
    },
    retract: () => add(at, safeZ, 0, 'rapid'),
    isAt: (p: XY) => Math.hypot(p.x - at.x, p.y - at.y) < SAME_POINT
  }
}

/** One toolpath per Z level. The finishing level is shifted sideways by the finishing pass offset. */
function forEachLevel(
  params: ToolpathGenerationParams,
  build: (moves: ReturnType<typeof levelMoves>, shift: number, isFinishing: boolean) => void
): ToolpathPoint[][] {
  return calculateZLevels(params.cutting).map((level) => {
    const moves = levelMoves(params, level.depth)
    build(moves, level.isFinishing ? params.cutting.finishingPassOffset : 0, level.isFinishing)
    return moves.points
  })
}

/** Every pass in the same direction, with a retract between them. */
export function generateRectilinearPattern(params: ToolpathGenerationParams): ToolpathPoint[][] {
  const face = buildFace(params.stock, params.cutting)
  return forEachLevel(params, (moves, shift) => {
    for (const pass of straightPasses(params, face, shift, false)) {
      moves.plungeAt(pass.a)
      moves.cutTo(pass.b)
      moves.retract()
    }
  })
}

/** Back and forth without lifting. The joins follow the edge of the region. */
export function generateZigzagPattern(params: ToolpathGenerationParams): ToolpathPoint[][] {
  const face = buildFace(params.stock, params.cutting)
  return forEachLevel(params, (moves, shift) => {
    straightPasses(params, face, shift, true).forEach((pass, i) => {
      if (i === 0) {
        moves.plungeAt(pass.a)
      } else if (!moves.isAt(pass.a)) {
        if (face.arcRadius !== null) moves.arcTo(pass.a, face.centre)
        else moves.cutTo(pass.a)
      }
      moves.cutTo(pass.b)
    })
    moves.retract()
  })
}

/**
 * A spiral around the stock's centre. On rectangular stock, the parts outside the region are skipped
 * with a rapid along the region's edge.
 */
export function generateSpiralPattern(params: ToolpathGenerationParams): ToolpathPoint[][] {
  const { stock, cutting, pattern } = params
  const face = buildFace(stock, cutting)
  const step = calculateEffectiveCuttingWidth(cutting.toolRadius, cutting.stepover)
  const outsideIn = pattern.spiralDirection !== 'inside-out'
  const climb = pattern.millingDirection === 'climb'

  const outer = face.stockRadius + face.margin
  const inner = Math.min(outer, cutting.toolRadius / 2)
  // Staying inside the stock, the edge needs one full turn before the spiral closes in
  const edgeTurns = cutting.clearStockExit ? 0 : 1
  const turns = edgeTurns + (outer - inner) / step
  // Climb milling (M3) keeps the remaining material on the tool's right: clockwise when it's in
  // the middle (outside in), counter-clockwise when it's around the tool (inside out)
  const turnSign = outsideIn === climb ? -1 : 1

  return forEachLevel(params, (moves, shift, isFinishing) => {
    const perTurn = (pattern.spiralSegmentsPerRevolution || 30) * (isFinishing ? 1.5 : 1)
    const count = Math.max(1, Math.ceil(turns * perTurn))
    // Turning the whole spiral moves its passes sideways, and it still covers everything
    const start = (pattern.angle * Math.PI) / 180 + (2 * Math.PI * shift) / step

    const pointAt = (k: number): XY => {
      const turn = (outsideIn ? k : count - k) / perTurn
      const r = Math.max(inner, outer - Math.max(0, turn - edgeTurns) * step)
      const a = start + (turnSign * 2 * Math.PI * k) / perTurn
      return { x: face.centre.x + r * Math.cos(a), y: face.centre.y + r * Math.sin(a) }
    }

    let lowered = false
    let prev = pointAt(0)
    for (let k = 1; k <= count; k++) {
      const next = pointAt(k)
      // Round stock: the whole spiral is inside the region
      const seg = face.arcRadius !== null ? { a: prev, b: next } : face.clip(prev, next)
      prev = next
      if (!seg) continue
      if (!lowered) {
        moves.plungeAt(seg.a)
        lowered = true
      } else if (!moves.isAt(seg.a)) {
        // The spiral never reaches the region's corners, so it comes back in on the side it left
        // by. Past the edges that side is clear of the stock; staying inside, it's on the stock.
        if (cutting.clearStockExit) {
          moves.rapidTo(seg.a)
        } else {
          moves.retract()
          moves.plungeAt(seg.a)
        }
      }
      moves.cutTo(seg.b)
    }
    if (lowered) moves.retract()
  })
}

/**
 * Z levels, top to bottom. The finishing pass, if any, is the last one.
 */
export function calculateZLevels(
  cutting: CuttingParameters
): Array<{ depth: number; isFinishing: boolean }> {
  const roughingDepth = cutting.totalDepth - (cutting.finishingPass ? cutting.finishingPassHeight : 0)
  // Without the small allowance, 1.1 / 0.1 rounds up to 12 passes
  const passes = Math.ceil(roughingDepth / cutting.stepdown - 1e-6)

  const levels: Array<{ depth: number; isFinishing: boolean }> = []
  for (let i = 1; i <= passes; i++) {
    levels.push({ depth: cutting.zOffset - Math.min(i * cutting.stepdown, roughingDepth), isFinishing: false })
  }
  if (cutting.finishingPass) {
    levels.push({ depth: cutting.zOffset - cutting.totalDepth, isFinishing: true })
  }
  return levels
}
