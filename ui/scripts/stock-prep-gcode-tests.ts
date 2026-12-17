/**
 * Stock Preparation: run the real generator over many setups and simulate the G-code it writes.
 *
 * Each program is parsed line by line and cut into a height map of the stock, so the checks are
 * about what the machine would do, not how the path was built:
 *   - the first XY move happens with Z raised, not at clearance height (nxt parks over the toolsetter)
 *   - below the safe height above the stock top, no rapid goes sideways through or over the stock
 *   - nothing cuts below the total depth
 *   - with "clear stock exit" on, the whole face reaches the total depth and no plunge touches the
 *     stock (except an inside-out spiral, which has to start in the middle), also when the stock is
 *     a little bigger than the size entered
 *   - "climb" really has the material on the tool's right (M3), "conventional" on its left
 *
 * Run: npx tsx ui/scripts/stock-prep-gcode-tests.ts   (CI: node dist/check-stock-prep.mjs)
 */
import assert from 'node:assert/strict'

import { generateGCode, validateGCodeParameters } from '../src/utils/gcode'
import { calculateOriginOffset, calculateToolpathStatistics, calculateZLevels, generateToolpath } from '../src/utils/toolpath'
import { keptSettings, stockPrepJobPath, stockPrepRunBlocker, stockPrepSaveBlocker } from '../src/utils/stockPreparationJob'
import type { StockPrepState } from '../src/utils/stockPreparationJob'
import { buildStockPreparationSvgPreview } from '../src/utils/stockPreparationSvgPreview'
import type { ToolpathGenerationParams } from '../src/utils/toolpathTypes'

const CELL = 1 // mm
const PARKED = { x: 400, y: 400, z: 100 }
const EPS = 1e-3
/** How far the real stock may reach past each edge of the size entered, when the tool exits the stock (mm) */
const OVERSIZE = 0.5

interface Move {
  line: string
  cmd: 'G0' | 'G1' | 'G2' | 'G3'
  from: { x: number; y: number; z: number }
  to: { x: number; y: number; z: number }
  i: number
  j: number
}

export function parseMoves(gcode: string): Move[] {
  const pos = { ...PARKED }
  const moves: Move[] = []
  for (const raw of gcode.split('\n')) {
    const line = raw.replace(/;.*$/, '').trim()
    const m = /^(G0|G1|G2|G3)\s/.exec(line)
    if (!m) continue
    const word = (c: string): number | undefined => {
      const w = new RegExp(`\\s${c}(-?[\\d.]+)`).exec(line)
      return w ? Number(w[1]) : undefined
    }
    const to = { x: word('X') ?? pos.x, y: word('Y') ?? pos.y, z: word('Z') ?? pos.z }
    moves.push({ line, cmd: m[1] as Move['cmd'], from: { ...pos }, to, i: word('I') ?? 0, j: word('J') ?? 0 })
    Object.assign(pos, to)
  }
  return moves
}

/** Straight pieces of a move; arcs are split finely enough not to matter at CELL size. */
function pieces(m: Move): Array<[number, number, number, number]> {
  if (m.cmd === 'G0' || m.cmd === 'G1') return [[m.from.x, m.from.y, m.to.x, m.to.y]]
  const cx = m.from.x + m.i
  const cy = m.from.y + m.j
  const r = Math.hypot(m.i, m.j)
  assert.ok(Math.abs(Math.hypot(m.to.x - cx, m.to.y - cy) - r) < 0.01, `arc end isn't on its circle: ${m.line}`)
  const a0 = Math.atan2(m.from.y - cy, m.from.x - cx)
  let sweep = Math.atan2(m.to.y - cy, m.to.x - cx) - a0
  if (m.cmd === 'G2' && sweep > 0) sweep -= 2 * Math.PI
  if (m.cmd === 'G3' && sweep < 0) sweep += 2 * Math.PI
  const n = Math.max(1, Math.ceil(Math.abs(sweep) * r))
  const out: Array<[number, number, number, number]> = []
  for (let k = 0; k < n; k++) {
    const a = a0 + (sweep * k) / n
    const b = a0 + (sweep * (k + 1)) / n
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a), cx + r * Math.cos(b), cy + r * Math.sin(b)])
  }
  return out
}

interface Cell {
  x: number
  y: number
  /** Distance to the nearest edge of the stock */
  edge: number
  top: number
}

function stockCells(p: ToolpathGenerationParams, over: number): Cell[] {
  const cells: Cell[] = []
  const round = p.stock.shape === 'circular'
  const w = round ? p.stock.diameter! : p.stock.x!
  const h = round ? p.stock.diameter! : p.stock.y!
  const o = round ? { x: -w / 2, y: -h / 2 } : calculateOriginOffset(w, h, p.stock.originPosition)
  // Cell centres plus the very edges, which are where strips get missed
  const axis = (len: number) => {
    const v = [0.01 - over, len + over - 0.01]
    for (let a = CELL / 2 - over; a < len + over; a += CELL) v.push(a)
    return v
  }
  for (const dx of axis(w)) {
    for (const dy of axis(h)) {
      const x = o.x + dx
      const y = o.y + dy
      const edge = over + (round ? w / 2 - Math.hypot(x, y) : Math.min(dx, w - dx, dy, h - dy))
      if (edge < 0.005) continue
      cells.push({ x, y, edge, top: p.cutting.zOffset })
    }
  }
  return cells
}

export interface Report {
  uncut: number
  /** How far in from the stock's edge anything is left uncut */
  uncutDepth: number
  lowestCut: number
  /** Sideways rapids below the safe height that touch the stock */
  lowRapids: string[]
  plunges: number
  descendsBeforeXY: boolean
  plungesInStock: string[]
  rightShare: number
}

export function simulate(gcode: string, p: ToolpathGenerationParams): Report {
  const R = p.cutting.toolRadius
  const stockTop = p.cutting.zOffset
  const safe = stockTop + p.cutting.safeZHeight
  const floor = stockTop - p.cutting.totalDepth
  const cells = stockCells(p, p.cutting.clearStockExit ? OVERSIZE : 0)
  const moves = parseMoves(gcode)
  const rep: Report = {
    uncut: 0, uncutDepth: 0, lowestCut: Infinity, lowRapids: [], plunges: 0, descendsBeforeXY: false, plungesInStock: [], rightShare: 0
  }
  let right = 0
  let left = 0

  const firstXY = moves.findIndex((m) => m.to.x !== m.from.x || m.to.y !== m.from.y)
  rep.descendsBeforeXY = firstXY < 0 || moves[firstXY].from.z < PARKED.z || moves[firstXY].to.z < PARKED.z

  for (const m of moves) {
    const dx = m.to.x - m.from.x
    const dy = m.to.y - m.from.y
    const sideways = Math.hypot(dx, dy) > EPS
    if (m.cmd === 'G0') {
      if (sideways && Math.min(m.from.z, m.to.z) < safe - EPS) {
        const onStock = (c: Cell) => {
          const t = Math.max(0, Math.min(1, ((c.x - m.from.x) * dx + (c.y - m.from.y) * dy) / (dx * dx + dy * dy)))
          return Math.hypot(c.x - m.from.x - t * dx, c.y - m.from.y - t * dy) <= R
        }
        if (cells.some(onStock)) rep.lowRapids.push(m.line)
      }
      continue
    }
    const z = Math.min(m.from.z, m.to.z)
    rep.lowestCut = Math.min(rep.lowestCut, z)
    const plunge = m.to.z < m.from.z - EPS
    if (plunge) rep.plunges++
    for (const [x1, y1, x2, y2] of pieces(m)) {
      const px = x2 - x1
      const py = y2 - y1
      const len2 = px * px + py * py
      for (const c of cells) {
        if (c.top <= z + EPS) continue
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((c.x - x1) * px + (c.y - y1) * py) / len2)) : 0
        const ex = c.x - (x1 + t * px)
        const ey = c.y - (y1 + t * py)
        if (ex * ex + ey * ey > R * R + 1e-6) continue
        if (plunge) {
          if (rep.plungesInStock[rep.plungesInStock.length - 1] !== m.line) rep.plungesInStock.push(m.line)
        } else if (len2 > 0) {
          if (px * ey - py * ex < 0) right++
          else left++
        }
        c.top = z
      }
    }
  }
  const uncutCells = cells.filter((c) => c.top > floor + EPS)
  rep.uncut = uncutCells.length / cells.length
  rep.uncutDepth = uncutCells.reduce((m, c) => Math.max(m, c.edge), 0)
  rep.rightShare = right / Math.max(1, right + left)
  return rep
}

type Over = {
  stock?: Partial<ToolpathGenerationParams['stock']>
  cutting?: Partial<ToolpathGenerationParams['cutting']>
  pattern?: Partial<ToolpathGenerationParams['pattern']>
  feeds?: Partial<ToolpathGenerationParams['feeds']>
}

export function setup(over: Over = {}): ToolpathGenerationParams {
  return {
    stock: { shape: 'rectangular', x: 60, y: 45, originPosition: 'front-left', ...over.stock },
    cutting: {
      toolRadius: 3, stepover: 30, stepdown: 1, zOffset: 0, totalDepth: 2, safeZHeight: 5, clearStockExit: true,
      finishingPass: false, finishingPassHeight: 0.2, finishingPassOffset: 0, ...over.cutting
    },
    pattern: {
      type: 'zigzag', angle: 0, millingDirection: 'climb', spiralSegmentsPerRevolution: 30,
      spiralDirection: 'outside-in', ...over.pattern
    },
    feeds: { xy: 1000, z: 300, spindleSpeed: 10000, coolant: 'off', ...over.feeds }
  }
}

function program(p: ToolpathGenerationParams, tool = 3, wcs = 1): string {
  return generateGCode(generateToolpath(p), p, tool, wcs)
}

/** The program's lines without comments and blank lines */
function commands(gcode: string): string[] {
  return gcode.split('\n').map((l) => l.replace(/;.*$/, '').trim()).filter(Boolean)
}

const failures: string[] = []
let ran = 0
function check(name: string, fn: () => void): void {
  ran++
  try {
    fn()
  } catch (e) {
    failures.push(`${name}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`)
  }
}

// ---- Every pattern, shape, angle and option ------------------------------------------------

const stocks: Array<[string, Partial<ToolpathGenerationParams['stock']>]> = [
  ['front-left', {}],
  ['center', { originPosition: 'center-center' }],
  ['back-right', { originPosition: 'back-right' }],
  ['round', { shape: 'circular', x: undefined, y: undefined, diameter: 50 }]
]
const patterns: Array<[string, Partial<ToolpathGenerationParams['pattern']>]> = []
for (const type of ['rectilinear', 'zigzag'] as const) {
  for (const angle of [0, 30, 45, 90, 200]) patterns.push([`${type} ${angle}`, { type, angle }])
}
for (const spiralDirection of ['outside-in', 'inside-out'] as const) {
  for (const spiralSegmentsPerRevolution of [10, 40]) {
    patterns.push([`spiral ${spiralDirection} ${spiralSegmentsPerRevolution}`, { type: 'spiral', spiralDirection, spiralSegmentsPerRevolution }])
  }
}
const cuts: Array<[string, Partial<ToolpathGenerationParams['cutting']>]> = [
  ['30%', {}],
  ['90%', { stepover: 90 }],
  ['big tool', { toolRadius: 15, stepover: 70 }],
  ['deep', { totalDepth: 9, stepdown: 3, stepover: 60 }],
  ['raised stock top', { zOffset: 1.5, stepover: 60 }],
  ['finishing', { finishingPass: true, finishingPassOffset: 1.5, stepover: 80 }],
  ['finishing, negative offset', { finishingPass: true, finishingPassOffset: -1.5, stepover: 80 }]
]

for (const [sName, stock] of stocks) {
  for (const [pName, pattern] of patterns) {
    for (const [cName, cutting] of cuts) {
      for (const millingDirection of ['climb', 'conventional'] as const) {
        for (const clearStockExit of [true, false]) {
          const p = setup({ stock, cutting: { ...cutting, clearStockExit }, pattern: { ...pattern, millingDirection } })
          if (validateGCodeParameters(p).length > 0) continue
          const name = `${sName}, ${pName}, ${cName}, ${millingDirection}, ${clearStockExit ? 'exits' : 'stays inside'}`
          const rep = simulate(program(p), p)
          check(`${name}: first XY move is made with Z raised`, () => assert.equal(rep.descendsBeforeXY, false))
          check(`${name}: no low rapid through the stock`, () => assert.equal(rep.lowRapids.length, 0, rep.lowRapids[0]))
          check(`${name}: never below total depth`, () =>
            assert.ok(rep.lowestCut >= p.cutting.zOffset - p.cutting.totalDepth - EPS, `cut to ${rep.lowestCut}`))
          if (clearStockExit) {
            check(`${name}: whole face cut`, () => assert.equal(rep.uncut, 0, `${(rep.uncut * 100).toFixed(1)}% left uncut`))
            const levels = pattern.spiralDirection === 'inside-out' ? calculateZLevels(p.cutting).length : 0
            check(`${name}: plunges clear of the stock`, () => assert.equal(rep.plungesInStock.length, levels, rep.plungesInStock[0]))
            if (pattern.type === 'spiral') {
              check(`${name}: stays down`, () => assert.equal(rep.plunges, calculateZLevels(p.cutting).length))
            }
            // A narrow cut is all on one side of the tool, so it shows the milling direction
            if (cName === '30%' && pattern.type !== 'zigzag') {
              check(`${name}: milling direction`, () =>
                millingDirection === 'climb'
                  ? assert.ok(rep.rightShare > 0.95, `only ${(rep.rightShare * 100).toFixed(0)}% of the cut is climb`)
                  : assert.ok(rep.rightShare < 0.05, `${(rep.rightShare * 100).toFixed(0)}% of the cut is climb`))
            }
          }
        }
      }
    }
  }
}

// Staying inside the stock, a round tool leaves its corners and small scallops between the ends
// of the passes (under 0.3 R here), but no strip along an edge
for (const type of ['rectilinear', 'zigzag'] as const) {
  for (const angle of [0, 90]) {
    check(`stays inside, ${type} ${angle}: no strip left along an edge`, () => {
      const p = setup({ cutting: { clearStockExit: false, stepover: 70 }, pattern: { type, angle } })
      const rep = simulate(program(p), p)
      assert.ok(rep.uncutDepth < 0.3 * p.cutting.toolRadius, `uncut ${rep.uncutDepth.toFixed(2)} mm in from the edge`)
    })
  }
}

// ---- The program around the cut ------------------------------------------------------------

check('no command nxt and RRF do not have', () => assert.doesNotMatch(program(setup()), /^M7500/m))
check('uses the tool it was given', () => assert.match(program(setup(), 7), /^T7\b/m))
for (const bad of [-1, undefined as unknown as number, null as unknown as number, 1.5]) {
  check(`refuses tool ${bad}`, () =>
    assert.throws(() => generateGCode(generateToolpath(setup()), setup(), bad, 1), /tool/i))
}
for (const [wcs, code] of [[1, 'G54'], [6, 'G59'], [7, 'G59.1'], [9, 'G59.3']] as const) {
  check(`WCS ${wcs} is ${code}`, () =>
    assert.match(program(setup(), 3, wcs), new RegExp(`^${code.replace('.', '\\.')}(\\s|$)`, 'm')))
}
check('raises Z, then WCS, rotation, tool, spindle, in that order', () => {
  const codes = commands(program(setup()))
  const want = ['G53 G0 Z{move.axes[2].max}', 'G54', 'M5011', 'T3', 'M3.9 S10000']
  const at = want.map((w) => codes.indexOf(w))
  assert.ok(at.every((n, i) => n >= 0 && (i === 0 || n > at[i - 1])), `${want.join(' / ')} found at ${at.join(', ')}`)
  assert.ok(codes.findIndex((c) => /^G0 /.test(c)) > at[at.length - 1], 'moves before the spindle is running')
})

for (const [coolant, code] of [['air', 'M7.1'], ['mist', 'M7'], ['flood', 'M8']] as const) {
  check(`${coolant} coolant: on once the spindle runs, off before it stops`, () => {
    const codes = commands(program(setup({ feeds: { coolant } })))
    const spindle = codes.indexOf('M3.9 S10000')
    assert.deepEqual(codes.slice(spindle, spindle + 2), ['M3.9 S10000', code])
    assert.deepEqual(codes.slice(-3), ['M9', 'M5.9', 'G27'])
  })
}
check('coolant off: no coolant commands', () => assert.doesNotMatch(program(setup()), /^M[789]\b/m))
check('ends by parking', () => assert.equal(commands(program(setup())).pop(), 'G27'))

check('statistics match the program', () => {
  const p = setup({ cutting: { finishingPass: true } })
  const path = generateToolpath(p)
  const stats = calculateToolpathStatistics(path, p.cutting)
  const cut = parseMoves(generateGCode(path, p, 3, 1)).filter((m) => m.cmd !== 'G0')
  const seconds = cut.reduce((t, m) => {
    const d = Math.hypot(m.to.x - m.from.x, m.to.y - m.from.y, m.to.z - m.from.z)
    return t + (d / (m.to.z < m.from.z ? p.feeds.z : p.feeds.xy)) * 60
  }, 0)
  assert.ok(Math.abs(stats.estimatedTime - seconds) <= 1, `${stats.estimatedTime} s, program cuts for ${seconds.toFixed(1)} s`)
  assert.deepEqual([stats.roughingPasses, stats.finishingPass], [2, true])
})

// ---- Parameters ----------------------------------------------------------------------------

check('no repeated level from rounding (1.1 mm in 0.1 mm steps)', () =>
  assert.equal(calculateZLevels({ ...setup().cutting, totalDepth: 1.1, stepdown: 0.1 }).length, 11))
check('a wide tool may face narrow stock when it exits the stock', () =>
  assert.deepEqual(validateGCodeParameters(setup({ stock: { x: 25 }, cutting: { toolRadius: 15 } })), []))
check('a wide tool may not stay inside narrow stock', () =>
  assert.notDeepEqual(validateGCodeParameters(setup({ stock: { x: 25 }, cutting: { toolRadius: 15, clearStockExit: false } })), []))

// ---- Preview -------------------------------------------------------------------------------

/** Where the X0 Y0 mark sits on the drawn stock: 0 = left/front edge, 1 = right/back edge */
function markOnStock(p: ToolpathGenerationParams): number[] {
  const view = buildStockPreparationSvgPreview(generateToolpath(p).slice(0, 1), p)
  const corners = [...view.stockPathD.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])])
  const share = (axis: 0 | 1, at: number) => {
    const all = corners.map((c) => c[axis])
    return (at - Math.min(...all)) / (Math.max(...all) - Math.min(...all))
  }
  const { x, y, arrow } = view.origin
  const [, , width, height] = view.viewBox.split(' ').map(Number)
  assert.ok(x - arrow >= 0 && x + arrow <= width && y - arrow >= 0 && y + arrow <= height, 'the mark is cut off')
  // SVG's Y runs downwards
  // `|| 0` turns -0 into 0
  return [share(0, x), 1 - share(1, y)].map((n) => Math.round(n * 1000) / 1000 || 0)
}
const sides = { left: 0, front: 0, center: 0.5, right: 1, back: 1 }
for (const fromFront of ['front', 'center', 'back'] as const) {
  for (const fromLeft of ['left', 'center', 'right'] as const) {
    for (const clearStockExit of [true, false]) {
      const originPosition = `${fromFront}-${fromLeft}`
      check(`preview marks X0 Y0 at ${originPosition}, ${clearStockExit ? 'exits' : 'stays inside'}`, () =>
        assert.deepEqual(markOnStock(setup({ stock: { originPosition }, cutting: { clearStockExit } })), [sides[fromLeft], sides[fromFront]]))
    }
  }
}
check('preview marks X0 Y0 in the middle of round stock', () =>
  assert.deepEqual(markOnStock(setup({ stock: { shape: 'circular', diameter: 80, originPosition: 'front-left' } })), [0.5, 0.5]))

// ---- Saving and running --------------------------------------------------------------------

const ready: StockPrepState = {
  connected: true, nxtReady: true, tool: 3, probeTool: 49, spindleSpeed: 10000, spindleMin: 8000, spindleMax: 24000,
  filename: 'stock-prep-001', errors: [], status: 'idle', homed: true
}
check('can save and run when everything is in order', () =>
  assert.deepEqual([stockPrepSaveBlocker(ready), stockPrepRunBlocker(ready)], [null, null]))
check('T0 is a real tool', () => assert.equal(stockPrepSaveBlocker({ ...ready, tool: 0 }), null))
const blocksSaving: Array<[string, Partial<StockPrepState>]> = [
  ['disconnected', { connected: false }], ['nxt not loaded', { nxtReady: false }], ['no tool', { tool: null }],
  ['probe loaded', { tool: 49 }], ['bad settings', { errors: ['Stepdown must be positive'] }],
  ['spindle too slow', { spindleSpeed: 7999 }], ['spindle too fast', { spindleSpeed: 24001 }],
  ['empty filename', { filename: '' }], ['filename with a quote', { filename: 'a"b' }], ['filename with a path', { filename: '../sys/config' }]
]
for (const [name, over] of blocksSaving) {
  check(`can't save or run: ${name}`, () => {
    assert.ok(stockPrepSaveBlocker({ ...ready, ...over }))
    assert.ok(stockPrepRunBlocker({ ...ready, ...over }))
  })
}
for (const [name, over] of [['job running', { status: 'processing' }], ['paused', { status: 'paused' }], ['not homed', { homed: false }]] as const) {
  check(`can save but not run: ${name}`, () => {
    assert.equal(stockPrepSaveBlocker({ ...ready, ...over }), null)
    assert.ok(stockPrepRunBlocker({ ...ready, ...over }))
  })
}
check('jobs go in the G-code folder', () => assert.equal(stockPrepJobPath('top-face_1'), '0:/gcodes/top-face_1.gcode'))

// ---- Settings kept from last time ----------------------------------------------------------

check('kept settings replace the defaults, except ones that are unusable or no longer exist', () =>
  assert.deepEqual(
    keptSettings(
      { stockX: 100, stepdown: 1, totalDepth: 2, filename: 'stock-prep-001', clearStockExit: true },
      { stockX: 50.24, stepdown: '3', totalDepth: null, filename: 'top', clearStockExit: false, stockZ: 20 }
    ),
    { stockX: 50.24, stepdown: 1, totalDepth: 2, filename: 'top', clearStockExit: false }
  ))
check('nothing kept yet gives the defaults', () => assert.deepEqual(keptSettings({ stockX: 100 }, undefined), { stockX: 100 }))

if (failures.length > 0) {
  const kinds = new Map<string, string[]>()
  for (const f of failures) {
    const kind = f.replace(/^.*(?:exits|stays inside): /, '').replace(/: .*/, '')
    kinds.set(kind, [...(kinds.get(kind) ?? []), f])
  }
  for (const [kind, list] of kinds) console.error(`FAIL x${list.length}  ${kind}\n      e.g. ${list[0]}`)
  console.error(`stock-prep-gcode-tests: ${failures.length} of ${ran} checks failed`)
  process.exit(1)
}
console.log(`stock-prep-gcode-tests: OK (${ran} checks)`)
