/**
 * Calibration panel session, version 2 (#22, #23): what has been measured and applied but not
 * saved, so it survives leaving the panel. Plain data and rules only (no DWC imports), so CI can
 * run its self-test with node; nxtCalSession.ts keeps it in DWC plugin settings.
 *
 * Durable values still go through Apply (M92 / M425 / globals) and Save (nxt-user-vars.g).
 */
import type { NxtBlockBasis, NxtBlockPosition } from './nxtCalibrationMath'

export const NXT_CAL_SESSION_VERSION = 2 as const

export type NxtCalSessionAxis = 'X' | 'Y' | 'Z' | 'A'
export type NxtCalLinearAxis = 'X' | 'Y' | 'Z'

/** The panel's sections, in the order of the procedure. */
export const NXT_CAL_STEPS = ['0', '1', '2', '3', '4', 'A', 'adv'] as const
export type NxtCalStep = (typeof NXT_CAL_STEPS)[number]

/** One M5014 run (global.nxtCalBacklashMeas), with what the panel knew around it. */
export type NxtCalBacklashRun = {
  /** Mean of B − A over the pairs (mm); its size is the backlash (or, for a Check, what's left). */
  m: number
  min: number
  max: number
  pairs: number
  /** M425 during the run: 0 for a measurement, the applied value for a Check. */
  inEffect: number
  /** M425 for the axis before the run; the panel re-sends it if the run fails. */
  savedM425: number
  /** The side of the face the dial is on (Z: always +1). */
  side: 1 | -1
}

/** One M5017 run (global.nxtCalBlockMeas). */
export type NxtCalBlockRun = {
  /** The block's measured size along X and along Y (mm). */
  x: number
  y: number
  /** Steps/mm, M425 and probe deflection for X and Y during the run. */
  basis: NxtBlockBasis
  /** Z steps/mm during the run. */
  stepsZ: number
  /** Z1 only: mean machine Z of the top and of the bed beside the block. */
  top: number | null
  bed: number | null
}

export type NxtCalSession = {
  v: typeof NXT_CAL_SESSION_VERSION
  openStep: NxtCalStep | null
  backlashAxis: NxtCalLinearAxis
  dialSide: 1 | -1
  backlashMeas: Partial<Record<NxtCalLinearAxis, NxtCalBacklashRun>>
  backlashCheck: Partial<Record<NxtCalLinearAxis, NxtCalBacklashRun>>
  blockP1: NxtCalBlockRun | null
  blockP2: NxtCalBlockRun | null
  /** Step 4: position 1 again after Apply. */
  blockCheck: NxtCalBlockRun | null
  /** Step 4, optional: position 1 at the far corner of the bed. */
  blockFar: NxtCalBlockRun | null
  /** Step 3: a position 1 run with the Z touches. */
  zMeas: NxtCalBlockRun | null
  /** Applied this session and not yet saved. */
  pendingSteps: Partial<Record<NxtCalSessionAxis, number>>
  pendingBacklash: Partial<Record<NxtCalSessionAxis, number>>
  pendingDeflection: number[] | null
  /** A axis section (unchanged from v1). */
  rotaryWcs: number
  aCommanded: number | null
  aActual: number | null
}

export function emptyNxtCalSession(): NxtCalSession {
  return {
    v: NXT_CAL_SESSION_VERSION,
    openStep: '0',
    backlashAxis: 'X',
    dialSide: 1,
    backlashMeas: {},
    backlashCheck: {},
    blockP1: null,
    blockP2: null,
    blockCheck: null,
    blockFar: null,
    zMeas: null,
    pendingSteps: {},
    pendingBacklash: {},
    pendingDeflection: null,
    rotaryWcs: 54,
    aCommanded: 90,
    aActual: null
  }
}

function finite(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function isLinearAxis(v: unknown): v is NxtCalLinearAxis {
  return v === 'X' || v === 'Y' || v === 'Z'
}

function isStep(v: unknown): v is NxtCalStep {
  return typeof v === 'string' && (NXT_CAL_STEPS as readonly string[]).includes(v)
}

function readPending(p: unknown): Partial<Record<NxtCalSessionAxis, number>> {
  const out: Partial<Record<NxtCalSessionAxis, number>> = {}
  if (p == null || typeof p !== 'object') return out
  for (const k of ['X', 'Y', 'Z', 'A'] as NxtCalSessionAxis[]) {
    const n = finite((p as Record<string, unknown>)[k])
    if (n != null) out[k] = n
  }
  return out
}

function readDeflection(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length < 2) return null
  const x = finite(v[0])
  const y = finite(v[1])
  return x == null || y == null ? null : [x, y, 0]
}

function readBacklashRun(v: unknown): NxtCalBacklashRun | null {
  if (v == null || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const m = finite(o.m)
  const min = finite(o.min)
  const max = finite(o.max)
  const pairs = finite(o.pairs)
  const inEffect = finite(o.inEffect)
  const savedM425 = finite(o.savedM425)
  if (m == null || min == null || max == null || pairs == null || pairs < 1 || inEffect == null || savedM425 == null) {
    return null
  }
  return { m, min, max, pairs, inEffect, savedM425, side: o.side === -1 ? -1 : 1 }
}

function readBacklashRuns(v: unknown): Partial<Record<NxtCalLinearAxis, NxtCalBacklashRun>> {
  const out: Partial<Record<NxtCalLinearAxis, NxtCalBacklashRun>> = {}
  if (v == null || typeof v !== 'object') return out
  for (const k of ['X', 'Y', 'Z'] as NxtCalLinearAxis[]) {
    const run = readBacklashRun((v as Record<string, unknown>)[k])
    if (run) out[k] = run
  }
  return out
}

function readBlockBasis(v: unknown): NxtBlockBasis | null {
  if (v == null || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const keys = ['stepsX', 'stepsY', 'backlashX', 'backlashY', 'dX', 'dY'] as const
  const vals = keys.map((k) => finite(o[k]))
  if (vals.some((n) => n == null)) return null
  const [stepsX, stepsY, backlashX, backlashY, dX, dY] = vals as number[]
  return { stepsX, stepsY, backlashX, backlashY, dX, dY }
}

function readBlockRun(v: unknown): NxtCalBlockRun | null {
  if (v == null || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const x = finite(o.x)
  const y = finite(o.y)
  const stepsZ = finite(o.stepsZ)
  const basis = readBlockBasis(o.basis)
  if (x == null || y == null || stepsZ == null || basis == null) return null
  const top = finite(o.top)
  const bed = finite(o.bed)
  // The Z touches come as a pair or not at all.
  return { x, y, basis, stepsZ, top: top != null && bed != null ? top : null, bed: top != null && bed != null ? bed : null }
}

/**
 * A stored session, checked field by field. A version 1 blob (the old phases) keeps only what was
 * applied and not saved, and the A axis fields: its measurements don't fit the new steps.
 */
export function normalizeNxtCalSession(raw: unknown): NxtCalSession | null {
  if (raw == null || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const s = emptyNxtCalSession()
  if (o.v === 1) {
    s.pendingSteps = readPending(o.pendingSteps)
    s.pendingBacklash = readPending(o.pendingBacklash)
    s.pendingDeflection = readDeflection(o.pendingDeflection)
  } else if (o.v === NXT_CAL_SESSION_VERSION) {
    if (o.openStep === null || isStep(o.openStep)) s.openStep = o.openStep
    if (isLinearAxis(o.backlashAxis)) s.backlashAxis = o.backlashAxis
    s.dialSide = o.dialSide === -1 ? -1 : 1
    s.backlashMeas = readBacklashRuns(o.backlashMeas)
    s.backlashCheck = readBacklashRuns(o.backlashCheck)
    s.blockP1 = readBlockRun(o.blockP1)
    s.blockP2 = readBlockRun(o.blockP2)
    s.blockCheck = readBlockRun(o.blockCheck)
    s.blockFar = readBlockRun(o.blockFar)
    s.zMeas = readBlockRun(o.zMeas)
    s.pendingSteps = readPending(o.pendingSteps)
    s.pendingBacklash = readPending(o.pendingBacklash)
    s.pendingDeflection = readDeflection(o.pendingDeflection)
  } else {
    return null
  }
  const wcs = finite(o.rotaryWcs)
  if (wcs != null) s.rotaryWcs = wcs
  if (o.aCommanded === null || finite(o.aCommanded) != null) s.aCommanded = o.aCommanded as number | null
  if (o.aActual === null || finite(o.aActual) != null) s.aActual = o.aActual as number | null
  return s
}

/** A deep copy, for storing (the panel's object is reactive). */
export function cloneNxtCalSession(s: NxtCalSession): NxtCalSession {
  return normalizeNxtCalSession(JSON.parse(JSON.stringify(s))) ?? emptyNxtCalSession()
}

/** After the block result is applied: positions 1 and 2 can't be applied twice. */
export function clearBlockPositions(s: NxtCalSession): void {
  s.blockP1 = null
  s.blockP2 = null
}

/** After Save: drop the measurements and the pending values; keep where the user is. */
export function clearSessionAfterSave(s: NxtCalSession): void {
  const keep = {
    openStep: s.openStep,
    backlashAxis: s.backlashAxis,
    dialSide: s.dialSide,
    rotaryWcs: s.rotaryWcs,
    aCommanded: s.aCommanded
  }
  Object.assign(s, emptyNxtCalSession(), keep)
}

/** Element i of an OM vector (Array, Map or index-keyed object). */
function omAt(value: unknown, i: number): unknown {
  if (Array.isArray(value)) return value[i]
  if (value instanceof Map) return value.has(i) ? value.get(i) : value.get(String(i))
  if (value != null && typeof value === 'object') return (value as Record<string, unknown>)[String(i)]
  return undefined
}

/**
 * global.nxtCalBacklashMeas = {axis index, |m|, m, min, max, V flag, M425 in effect} (M5014).
 * The panel adds what it knew: the M425 before the run, the dial's side and the pairs asked for.
 */
export function parseBacklashMeas(
  om: unknown,
  ctx: { savedM425: number; side: 1 | -1; pairs: number }
): { axis: NxtCalLinearAxis; verify: boolean; run: NxtCalBacklashRun } | null {
  const idx = finite(omAt(om, 0))
  const m = finite(omAt(om, 2))
  const min = finite(omAt(om, 3))
  const max = finite(omAt(om, 4))
  const v = finite(omAt(om, 5))
  const inEffect = finite(omAt(om, 6))
  if (idx == null || m == null || min == null || max == null || v == null || inEffect == null) return null
  const axis = (['X', 'Y', 'Z'] as NxtCalLinearAxis[])[idx]
  if (!axis) return null
  return {
    axis,
    verify: v === 1,
    run: { m, min, max, pairs: ctx.pairs, inEffect, savedM425: ctx.savedM425, side: axis === 'Z' ? 1 : ctx.side }
  }
}

/**
 * global.nxtCalBlockMeas = {P, size X, size Y, steps X, Y, Z, M425 X, Y, deflection X, Y, top, bed}
 * (M5017).
 */
export function parseBlockMeas(om: unknown): { pos: 1 | 2; run: NxtCalBlockRun } | null {
  const pos = finite(omAt(om, 0))
  if (pos !== 1 && pos !== 2) return null
  const run = readBlockRun({
    x: omAt(om, 1),
    y: omAt(om, 2),
    stepsZ: omAt(om, 5),
    basis: {
      stepsX: omAt(om, 3),
      stepsY: omAt(om, 4),
      backlashX: omAt(om, 6),
      backlashY: omAt(om, 7),
      dX: omAt(om, 8),
      dY: omAt(om, 9)
    },
    top: omAt(om, 10),
    bed: omAt(om, 11)
  })
  return run ? { pos, run } : null
}

/** A block run as blockCalibration's input. */
export function blockPosition(run: NxtCalBlockRun): NxtBlockPosition {
  return { x: run.x, y: run.y, basis: { ...run.basis } }
}

/**
 * The error in a code's reply, or null. DWC's sendCode resolves with the reply text even when the
 * macro aborts, so a failed M5014 / M5017 shows only as an "Error: ..." line.
 */
export function macroReplyError(reply: unknown): string | null {
  if (typeof reply !== 'string') return null
  for (const line of reply.split(/\r?\n/)) {
    const m = /^\s*Error:\s*(.*)$/.exec(line)
    if (m) return m[1].trim() || 'Error'
  }
  return null
}

/** Self-test (dist/check-cal-session.mjs). */
export function runNxtCalSessionSelfTest(): void {
  function fail(msg: string): never {
    throw new Error(`nxtCalSessionModel: ${msg}`)
  }
  const basis: NxtBlockBasis = { stepsX: 800, stepsY: 802.29, backlashX: 0.07, backlashY: 0.045, dX: 0.031, dY: 0.221 }

  // v1 → v2: pending values kept, phase progress dropped.
  const v1 = normalizeNxtCalSession({
    v: 1,
    openPhase: '3',
    calMode: 'probe',
    travelLegs: [{ commanded: 8, measured: 8.01 }],
    defMeasuredX: 76.1,
    pendingSteps: { X: 799.5, Q: 1, Y: 'x' },
    pendingBacklash: { Z: 0.02 },
    pendingDeflection: [0.03, 0.04, 0.05],
    rotaryWcs: 55,
    aCommanded: 180,
    aActual: 179.9
  })
  if (!v1) fail('a v1 blob must migrate, not be dropped')
  const m = v1 as NxtCalSession
  if (m.v !== 2) fail('migrated session must be version 2')
  if (JSON.stringify(m.pendingSteps) !== '{"X":799.5}' || JSON.stringify(m.pendingBacklash) !== '{"Z":0.02}') {
    fail('v1 pending steps/backlash must be kept (and only valid axes)')
  }
  if (JSON.stringify(m.pendingDeflection) !== '[0.03,0.04,0]') fail('v1 pending deflection kept with Z = 0')
  if (m.openStep !== '0' || m.blockP1 !== null || (m as unknown as Record<string, unknown>).travelLegs !== undefined) {
    fail('v1 progress must be dropped')
  }
  if (m.rotaryWcs !== 55 || m.aCommanded !== 180 || m.aActual !== 179.9) fail('the A axis fields carry over')

  if (normalizeNxtCalSession({ v: 3 }) !== null || normalizeNxtCalSession(null) !== null) {
    fail('unknown versions read as no session')
  }

  // Round trip.
  const s = emptyNxtCalSession()
  s.openStep = '2'
  s.backlashAxis = 'Y'
  s.dialSide = -1
  s.backlashMeas.Y = { m: -0.072, min: -0.075, max: -0.068, pairs: 3, inEffect: 0, savedM425: 0.05, side: -1 }
  s.blockP1 = { x: 76.198, y: 25.617, basis, stepsZ: 800, top: null, bed: null }
  s.zMeas = { x: 76.2, y: 25.4, basis, stepsZ: 800, top: -20.1, bed: -70.9 }
  s.pendingSteps = { Y: 799.6 }
  s.pendingDeflection = [0.033, 0.07, 0]
  const back = normalizeNxtCalSession(JSON.parse(JSON.stringify(s)))
  if (JSON.stringify(back) !== JSON.stringify(s)) fail('a v2 session must survive a JSON round trip unchanged')
  const copy = cloneNxtCalSession(s)
  copy.blockP1!.basis.stepsX = 1
  if (s.blockP1!.basis.stepsX !== 800) fail('clone must be deep')

  // Bad parts are dropped, the rest kept.
  const bad = normalizeNxtCalSession({
    v: 2,
    openStep: '9',
    backlashAxis: 'A',
    blockP1: { x: 76, y: 25, basis: { ...basis, dY: null }, stepsZ: 800 },
    blockP2: { x: 25.4, y: 76.2, basis, stepsZ: 800, top: 1 },
    backlashMeas: { X: { m: 0.07, min: 0.06, max: 0.08, pairs: 0, inEffect: 0, savedM425: 0 } }
  })!
  if (bad.openStep !== '0' || bad.backlashAxis !== 'X') fail('unknown step / axis fall back to the defaults')
  if (bad.blockP1 !== null) fail('a block run with a missing basis value is dropped')
  if (!bad.blockP2 || bad.blockP2.top !== null || bad.blockP2.bed !== null) fail('a top without a bed is dropped')
  if (bad.backlashMeas.X) fail('a backlash run with 0 pairs is dropped')

  // After Apply and after Save.
  const a = cloneNxtCalSession(s)
  a.blockP2 = { x: 25.394, y: 76.247, basis, stepsZ: 800, top: null, bed: null }
  clearBlockPositions(a)
  if (a.blockP1 || a.blockP2 || !a.zMeas || a.pendingSteps.Y !== 799.6) fail('Apply clears positions 1 and 2 only')
  clearSessionAfterSave(a)
  if (a.zMeas || a.backlashMeas.Y || Object.keys(a.pendingSteps).length || a.pendingDeflection) {
    fail('Save clears measurements and pending values')
  }
  if (a.openStep !== '2' || a.backlashAxis !== 'Y' || a.dialSide !== -1) fail('Save keeps where the user is')

  // Macro results.
  const bl = parseBacklashMeas([1, 0.072, -0.072, -0.075, -0.068, 0, 0], { savedM425: 0.05, side: -1, pairs: 3 })
  if (!bl || bl.axis !== 'Y' || bl.verify || bl.run.m !== -0.072 || bl.run.savedM425 !== 0.05 || bl.run.side !== -1) {
    fail('parseBacklashMeas: axis index, mean, and the panel context')
  }
  const blZ = parseBacklashMeas(new Map<number, number>([[0, 2], [1, 0.01], [2, 0.01], [3, 0], [4, 0.02], [5, 1], [6, 0.03]]), {
    savedM425: 0.03,
    side: -1,
    pairs: 3
  })
  if (!blZ || blZ.axis !== 'Z' || !blZ.verify || blZ.run.side !== 1 || blZ.run.inEffect !== 0.03) {
    fail('parseBacklashMeas: Z is always side +1; V1 is a Check; Map from the OM')
  }
  if (parseBacklashMeas([3, 0, 0, 0, 0, 0, 0], { savedM425: 0, side: 1, pairs: 3 }) !== null) {
    fail('parseBacklashMeas: A (index 3) is not measured here')
  }
  const bk = parseBlockMeas([2, 25.394, 76.247, 800, 802.29, 800, 0.07, 0.045, 0.031, 0.221, null, null])
  if (!bk || bk.pos !== 2 || bk.run.x !== 25.394 || bk.run.y !== 76.247 || bk.run.top !== null) {
    fail('parseBlockMeas: position 2 without Z')
  }
  if (JSON.stringify(bk.run.basis) !== JSON.stringify(basis) || bk.run.stepsZ !== 800) {
    fail('parseBlockMeas: the basis in the order M5017 writes it')
  }
  const bz = parseBlockMeas({ 0: 1, 1: 76.2, 2: 25.4, 3: 800, 4: 800, 5: 799, 6: 0, 7: 0, 8: 0, 9: 0, 10: -20, 11: -70.8 })
  if (!bz || bz.run.top !== -20 || bz.run.bed !== -70.8 || bz.run.stepsZ !== 799) fail('parseBlockMeas: Z1 top and bed')
  if (parseBlockMeas([3, 1, 1, 1, 1, 1, 0, 0, 0, 0, null, null]) !== null) fail('parseBlockMeas: position 1 or 2 only')
  const pos = blockPosition(bk.run)
  if (pos.x !== 25.394 || pos.basis.dY !== 0.221) fail('blockPosition')

  if (macroReplyError('') !== null || macroReplyError(undefined) !== null || macroReplyError('M5017: X 76.2 mm') !== null) {
    fail('macroReplyError: no error in a normal reply')
  }
  const err = macroReplyError('Warning: something\nError: M5017: Position 2: X measured 76.2 mm. Is the block in position 2?')
  if (err !== 'M5017: Position 2: X measured 76.2 mm. Is the block in position 2?') fail('macroReplyError: the Error line')
}
