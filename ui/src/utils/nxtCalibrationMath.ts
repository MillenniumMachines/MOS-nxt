/**
 * Calibration formulas from docs/CALIBRATION.md: steps/mm and probe deflection from the 1-2-3
 * block in two positions, Z steps/mm, backlash from a dial indicator, and the saved vectors.
 */

export type StepsCorrectionResult = {
  newSteps: number
  ratio: number
  percentChange: number
}

export type CalibrationWarn = string

/** 1-2-3 block face lengths in mm (1″, 2″, 3″). */
export const NXT_123_BLOCK_MM = {
  inch1: 25.4,
  inch2: 50.8,
  inch3: 76.2
} as const

export type NxtCalAxisLetter = 'X' | 'Y' | 'Z' | 'A'

/**
 * Element order of the saved calibration vectors global.nxtCalSteps (M92) and
 * global.nxtCalBacklash (M425) in nxt-user-vars.g; nxt-cal-apply.g re-applies them at boot.
 */
export const NXT_CAL_AXES: readonly NxtCalAxisLetter[] = ['X', 'Y', 'Z', 'A']

export type NxtCalAxisVector = Array<number | null>

function calCell(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function calVectorOrNull(vec: NxtCalAxisVector): NxtCalAxisVector | null {
  return vec.some((v) => v != null) ? vec : null
}

/**
 * Saved calibration vector from the OM ({X, Y, Z, A}; Array, Map or index-keyed object).
 * Unset axes stay null (not 0); null when the global is missing or no axis is set.
 */
export function readCalAxisVector(value: unknown): NxtCalAxisVector | null {
  if (value == null) return null
  const at = (i: number): unknown => {
    if (Array.isArray(value)) return value[i]
    if (value instanceof Map) return value.has(i) ? value.get(i) : value.get(String(i))
    if (typeof value === 'object') return (value as Record<string, unknown>)[String(i)]
    return undefined
  }
  return calVectorOrNull(NXT_CAL_AXES.map((_, i) => calCell(at(i))))
}

/** Saved vector with this session's applied (pending) values on top; the input is not changed. */
export function mergeCalAxisVector(
  saved: NxtCalAxisVector | null,
  pending: Partial<Record<NxtCalAxisLetter, number>>
): NxtCalAxisVector | null {
  return calVectorOrNull(
    NXT_CAL_AXES.map((letter, i) => calCell(pending[letter]) ?? calCell(saved?.[i]))
  )
}

/** 6 decimals, so String() never gives exponent notation (a regression intercept can be 1e-17). */
function roundCalValue(v: number): number {
  return Number(v.toFixed(6)) || 0
}

/** RRF array literal for nxt-user-vars.g, e.g. {799.35, 802.29, null, null}; 6 decimals, never exponent notation. */
export function formatCalAxisVector(vec: NxtCalAxisVector | null): string {
  if (vec == null) return 'null'
  const cell = (v: number | null) => (v == null ? 'null' : String(roundCalValue(v)))
  return `{${NXT_CAL_AXES.map((_, i) => cell(calCell(vec[i]))).join(', ')}}`
}

export type NxtCustomCalKey = `nxtCustom${NxtCalAxisLetter}${'Steps' | 'Backlash'}`

/** Custom platform's steps/mm (M92) and backlash (M425) keys; the generated pack overlays use them. */
export const NXT_CUSTOM_CAL_KEYS: readonly NxtCustomCalKey[] = [
  ...NXT_CAL_AXES.map((a): NxtCustomCalKey => `nxtCustom${a}Steps`),
  ...NXT_CAL_AXES.map((a): NxtCustomCalKey => `nxtCustom${a}Backlash`)
]

/** This session's applied values as Custom keys, e.g. ['nxtCustomXSteps', 799.35]; finite only, 6 decimals. */
export function customCalPendingKeys(
  pendingSteps: Partial<Record<NxtCalAxisLetter, number>>,
  pendingBacklash: Partial<Record<NxtCalAxisLetter, number>>
): Array<[NxtCustomCalKey, number]> {
  const out: Array<[NxtCustomCalKey, number]> = []
  for (const [pending, kind] of [
    [pendingSteps, 'Steps'],
    [pendingBacklash, 'Backlash']
  ] as const) {
    for (const a of NXT_CAL_AXES) {
      const v = calCell(pending[a])
      if (v != null) out.push([`nxtCustom${a}${kind}`, roundCalValue(v)])
    }
  }
  return out
}

/**
 * Copy live (OM) values that changed from `before` to `after` into `form`, for fields still showing
 * `before`. A field edited since keeps the edit. For a form that stays mounted while another panel
 * changes the same globals (Configuration's Custom steps vs Calibration Save).
 */
export function syncUneditedFromLive(
  form: Record<string, unknown>,
  before: Record<string, number | null> | undefined,
  after: Record<string, number | null>,
  keys: readonly string[]
): void {
  if (before == null) return
  for (const k of keys) {
    const was = before[k] ?? null
    const now = after[k] ?? null
    if (now !== was && (form[k] ?? null) === was) form[k] = now
  }
}

const SOFT_PCT_WARN = 5

function isFiniteNumber(n: number): boolean {
  return typeof n === 'number' && Number.isFinite(n)
}

export function roughStepsCorrection(
  currentSteps: number,
  commanded: number,
  actual: number
): { result: StepsCorrectionResult | null; errors: string[]; warnings: CalibrationWarn[] } {
  const errors: string[] = []
  const warnings: CalibrationWarn[] = []
  if (!(currentSteps > 0)) errors.push('Current steps must be > 0')
  if (!isFiniteNumber(commanded) || commanded === 0) {
    errors.push('Commanded distance must be a non-zero number (may be negative)')
  }
  if (!isFiniteNumber(actual) || actual === 0) {
    errors.push('Actual measured distance must be a non-zero number (may be negative)')
  }
  if (errors.length) return { result: null, errors, warnings }

  if (Math.sign(commanded) !== Math.sign(actual)) {
    errors.push('Commanded and actual must have the same sign — check entries')
    return { result: null, errors, warnings }
  }

  const ratio = commanded / actual
  const newSteps = currentSteps * ratio
  const percentChange = (ratio - 1) * 100
  if (Math.abs(percentChange) > SOFT_PCT_WARN) {
    warnings.push(`Change is ${percentChange.toFixed(2)}% (over ±${SOFT_PCT_WARN}% soft limit)`)
  }
  return {
    result: { newSteps, ratio, percentChange },
    errors,
    warnings
  }
}

/** Ball diameter implied by configured tip radius (confirmation readout). */
export function probeTipDiameterMm(radiusMm: number): number {
  return 2 * radiusMm
}

/** Typical max physical stylus deflection (mm); above this → tip / setup issue. */
export const IMPLAUSIBLE_EXTERNAL_DEFLECTION_MM = 0.5

/**
 * Configured tip radius that looks like a common ball *diameter* entered as radius
 * (e.g. 2 mm for a 2 mm tip → true R = 1).
 */
export const SUSPECT_TIP_DIAMETER_AS_RADIUS_MM = 2.0

export function implausibleExternalDeflection(
  proposedD: number,
  limitMm: number = IMPLAUSIBLE_EXTERNAL_DEFLECTION_MM
): boolean {
  return Number.isFinite(proposedD) && Math.abs(proposedD) > limitMm
}

export function suspectTipDiameterAsRadius(
  tipRadiusMm: number,
  thresholdMm: number = SUSPECT_TIP_DIAMETER_AS_RADIUS_MM
): boolean {
  return Number.isFinite(tipRadiusMm) && tipRadiusMm >= thresholdMm
}

// ---------------------------------------------------------------------------
// Block on its side in two positions (#22), Z, dial backlash (#23), direct entry.
// Warnings and refusals are codes; the panel turns them into strings (en.json).
// ---------------------------------------------------------------------------

/** A warning or refusal: `code` names the string, `axis` and `value` fill it in. */
export type NxtCalNotice = { code: string; axis?: NxtCalAxisLetter; value?: number }

/** A steps/mm change under this (0.02%) starts unticked: "no change needed". */
export const CAL_SMALL_CHANGE = 0.0002
/** |k − 1| over 1% warns; over 3% is refused (wrong position, wrong microstepping). */
export const CAL_K_WARN = 0.01
export const CAL_K_REFUSE = 0.03
/** A proposal more than 1% from the platform's nominal steps/mm warns. */
export const CAL_NOMINAL_WARN = 0.01
/**
 * Step 4: position 1 again, and the far corner, agree within this (mm). Common hobby probes are
 * rated 0.01 mm a touch, and a size is two faces, so a tighter band fails on probe noise.
 */
export const CAL_CHECK_MM = 0.02
/**
 * Backlash Check passes under half a 0.01 mm dial division (mean of the pairs). At 0.01 a dial
 * reads M425 0.02 too high as one division off, and that passed (bench, 2026-12-12).
 */
export const CAL_BACKLASH_PASS_MM = 0.005
/** Dial backlash: over 0.05 mm is a lot; pairs spread over 0.02 mm vary a lot. */
export const BACKLASH_LARGE_MM = 0.05
export const BACKLASH_SCATTER_MM = 0.02
/** Deflection basis: out of date when steps/mm differ by over 0.01% or backlash by over 0.002 mm. */
export const DEFLECTION_BASIS_STEPS_REL = 1e-4
export const DEFLECTION_BASIS_BACKLASH_MM = 0.002

/** The settings a block measurement was taken with (steps/mm, M425 and nxtProbeDeflection, X and Y). */
export type NxtBlockBasis = {
  stepsX: number
  stepsY: number
  backlashX: number
  backlashY: number
  dX: number
  dY: number
}

/** One M5017 run: the block's size along X and along Y, and the settings in effect. */
export type NxtBlockPosition = { x: number; y: number; basis: NxtBlockBasis }

/** The block's 3 in and 1 in sizes (nominal 76.2 / 25.4, or measured). */
export type NxtBlockSizes = { long: number; short: number }

export type NxtBlockAxisResult = {
  /** Measured length / true length; null with position 1 only. */
  k: number | null
  basisSteps: number
  newSteps: number | null
  percentChange: number | null
  /** Under 0.02%: the steps/mm row starts unticked. */
  smallChange: boolean
  applySteps: boolean
  /** k·W − S: backlash plus 2 × (true deflection − configured D); null with position 1 only. */
  e: number | null
  basisD: number
  /** D if this axis's new steps/mm is applied: basis D + E/2. */
  dWithSteps: number | null
  /** D if the steps/mm stays: basis D + the mean of (W − S)/2. */
  dKeepSteps: number
  /** dWithSteps or dKeepSteps, by applySteps. */
  newD: number
}

export type NxtBlockResult = {
  refusal: NxtCalNotice | null
  warnings: NxtCalNotice[]
  positionOneOnly: boolean
  x: NxtBlockAxisResult | null
  y: NxtBlockAxisResult | null
  /** Axes whose steps/mm is applied without their deflection: the deflection goes out of date. */
  deflectionLeftOut: Array<'X' | 'Y'>
}

export type NxtBlockOptions = {
  /** Nominal steps/mm for X and Y; null on Custom (no nominal warning). */
  nominal?: { x: number; y: number } | null
  /** Tick state of the steps/mm rows; default: ticked unless under 0.02%. */
  applySteps?: { x?: boolean; y?: boolean }
  /** Tick state of the deflection rows; default ticked. */
  applyDeflection?: { x?: boolean; y?: boolean }
}

function sameBlockBasis(a: NxtBlockBasis, b: NxtBlockBasis): boolean {
  const rel = (p: number, q: number) => Math.abs(p - q) <= 1e-6 * Math.max(Math.abs(p), Math.abs(q), 1)
  const abs = (p: number, q: number) => Math.abs(p - q) <= 1e-6
  return (
    rel(a.stepsX, b.stepsX) &&
    rel(a.stepsY, b.stepsY) &&
    abs(a.backlashX, b.backlashX) &&
    abs(a.backlashY, b.backlashY) &&
    abs(a.dX, b.dX) &&
    abs(a.dY, b.dY)
  )
}

/** The 1% / 3% guards and the nominal check; returns a refusal, or null and adds warnings. */
function stepsNotices(
  axis: NxtCalAxisLetter,
  k: number,
  newSteps: number,
  nominal: number | null | undefined,
  warnings: NxtCalNotice[]
): NxtCalNotice | null {
  const pct = (k - 1) * 100
  if (!isFiniteNumber(k) || Math.abs(k - 1) > CAL_K_REFUSE) return { code: 'kTooLarge', axis, value: pct }
  if (Math.abs(k - 1) > CAL_K_WARN) warnings.push({ code: 'kLarge', axis, value: pct })
  if (nominal != null && nominal > 0 && Math.abs(newSteps / nominal - 1) > CAL_NOMINAL_WARN) {
    warnings.push({ code: 'offNominal', axis, value: nominal })
  }
  return null
}

function deflectionNotice(axis: NxtCalAxisLetter, d: number): NxtCalNotice | null {
  if (d < 0) return { code: 'deflectionNegative', axis, value: d }
  if (implausibleExternalDeflection(d)) return { code: 'deflectionLarge', axis, value: d }
  return null
}

/**
 * Steps/mm and deflection from the 1-2-3 block standing on its side (a 1 × 3 in face down).
 * Position 1: the 3 in side along X, the 1 in side along Y; position 2: turned a quarter turn.
 * An outside size reads k·W − E, so for each axis k = (S₁ − S₂) / (W₁ − W₂) and E = k·W − S.
 * New steps/mm = basis steps/mm × k (never the live value); new D = basis D + E/2.
 * Position 1 only (p2 null): D = basis D + (W − S)/2, which assumes the steps/mm are right.
 */
export function blockCalibration(
  p1: NxtBlockPosition | null,
  p2: NxtBlockPosition | null,
  sizes: NxtBlockSizes,
  opts: NxtBlockOptions = {}
): NxtBlockResult {
  const warnings: NxtCalNotice[] = []
  const positionOneOnly = p2 == null
  const refuse = (refusal: NxtCalNotice): NxtBlockResult => ({
    refusal,
    warnings,
    positionOneOnly,
    x: null,
    y: null,
    deflectionLeftOut: []
  })
  if (p1 == null) return refuse({ code: 'missingPosition1' })
  const finite = [p1.x, p1.y, ...(p2 ? [p2.x, p2.y] : [])].every(isFiniteNumber)
  if (!finite) return refuse({ code: 'notFinite' })
  if (!(sizes.short > 0 && sizes.long > sizes.short)) return refuse({ code: 'badSizes' })
  if (p2 && !sameBlockBasis(p1.basis, p2.basis)) return refuse({ code: 'basisMismatch' })

  const b = p1.basis
  const axes = [
    {
      axis: 'X' as const,
      w1: sizes.long,
      w2: sizes.short,
      s1: p1.x,
      s2: p2?.x,
      steps: b.stepsX,
      d: b.dX,
      nominal: opts.nominal?.x,
      applyS: opts.applySteps?.x,
      applyD: opts.applyDeflection?.x ?? true
    },
    {
      axis: 'Y' as const,
      w1: sizes.short,
      w2: sizes.long,
      s1: p1.y,
      s2: p2?.y,
      steps: b.stepsY,
      d: b.dY,
      nominal: opts.nominal?.y,
      applyS: opts.applySteps?.y,
      applyD: opts.applyDeflection?.y ?? true
    }
  ]
  const results: NxtBlockAxisResult[] = []
  const deflectionLeftOut: Array<'X' | 'Y'> = []
  for (const a of axes) {
    let r: NxtBlockAxisResult
    if (a.s2 == null) {
      const dKeep = a.d + (a.w1 - a.s1) / 2
      r = {
        k: null,
        basisSteps: a.steps,
        newSteps: null,
        percentChange: null,
        smallChange: false,
        applySteps: false,
        e: null,
        basisD: a.d,
        dWithSteps: null,
        dKeepSteps: dKeep,
        newD: dKeep
      }
    } else {
      const k = (a.s1 - a.s2) / (a.w1 - a.w2)
      const newSteps = a.steps * k
      const refusal = stepsNotices(a.axis, k, newSteps, a.nominal, warnings)
      if (refusal) return refuse(refusal)
      const e = k * a.w1 - a.s1
      const dWith = a.d + e / 2
      const dKeep = a.d + (a.w1 - a.s1 + (a.w2 - a.s2)) / 4
      const smallChange = Math.abs(k - 1) < CAL_SMALL_CHANGE
      const applySteps = a.applyS ?? !smallChange
      r = {
        k,
        basisSteps: a.steps,
        newSteps,
        percentChange: (k - 1) * 100,
        smallChange,
        applySteps,
        e,
        basisD: a.d,
        dWithSteps: dWith,
        dKeepSteps: dKeep,
        newD: applySteps ? dWith : dKeep
      }
    }
    const dn = deflectionNotice(a.axis, r.newD)
    if (dn) warnings.push(dn)
    if (r.applySteps && !a.applyD) deflectionLeftOut.push(a.axis)
    results.push(r)
  }
  if (positionOneOnly) warnings.unshift({ code: 'assumesSteps' })
  return { refusal: null, warnings, positionOneOnly, x: results[0], y: results[1], deflectionLeftOut }
}

export type NxtZResult = {
  refusal: NxtCalNotice | null
  warnings: NxtCalNotice[]
  k: number | null
  basisSteps: number
  newSteps: number | null
  percentChange: number | null
  smallChange: boolean
}

/**
 * Z steps/mm from downward touches on the bed beside the block and on its top: both are
 * touches moving down, so probe offsets and backlash cancel. k = (top − bed) / height.
 */
export function zCalibration(
  meas: { top: number; bed: number },
  height: number,
  basisStepsZ: number,
  nominal: number | null
): NxtZResult {
  const warnings: NxtCalNotice[] = []
  const empty = (refusal: NxtCalNotice): NxtZResult => ({
    refusal,
    warnings,
    k: null,
    basisSteps: basisStepsZ,
    newSteps: null,
    percentChange: null,
    smallChange: false
  })
  if (![meas.top, meas.bed, height, basisStepsZ].every(isFiniteNumber) || !(height > 0) || !(basisStepsZ > 0)) {
    return empty({ code: 'notFinite', axis: 'Z' })
  }
  const k = (meas.top - meas.bed) / height
  const newSteps = basisStepsZ * k
  const refusal = stepsNotices('Z', k, newSteps, nominal, warnings)
  if (refusal) return empty(refusal)
  return {
    refusal: null,
    warnings,
    k,
    basisSteps: basisStepsZ,
    newSteps,
    percentChange: (k - 1) * 100,
    smallChange: Math.abs(k - 1) < CAL_SMALL_CHANGE
  }
}

/** One reading pair: A after arriving toward the face, B after arriving away from it. */
export type NxtDialPair = { a: number; b: number }

export type NxtDialResult = {
  /** mean(B − A); its sign depends only on which way the dial counts. */
  m: number
  backlash: number
  min: number
  max: number
  spread: number
  pairs: number
  /** Some pairs positive and some negative: something moved (ignored when verifying). */
  mixedSign: boolean
  /** Over 0.05 mm (not when verifying). */
  large: boolean
  /** Pairs spread over 0.02 mm. */
  scattered: boolean
}

/**
 * Backlash from the dial read at the same commanded position after arriving from each side
 * (Buildbotics' method): backlash = |mean(B − A)|. With `verify` (M425 left on) the mean is
 * the residual, and pairs near 0 of either sign are just scatter.
 */
export function dialBacklash(pairs: NxtDialPair[], verify: boolean): NxtDialResult | null {
  if (!pairs.length || !pairs.every((p) => isFiniteNumber(p.a) && isFiniteNumber(p.b))) return null
  const d = pairs.map((p) => p.b - p.a)
  const m = d.reduce((s, v) => s + v, 0) / d.length
  return dialBacklashFromSummary({ m, min: Math.min(...d), max: Math.max(...d), pairs: d.length }, verify)
}

/** The same result from what M5014 reports: the mean, smallest and largest B − A over the pairs. */
export function dialBacklashFromSummary(
  sum: { m: number; min: number; max: number; pairs: number },
  verify: boolean
): NxtDialResult | null {
  const { m, min, max, pairs } = sum
  if (![m, min, max].every(isFiniteNumber) || !(pairs >= 1) || min > max) return null
  return {
    m,
    backlash: Math.abs(m),
    min,
    max,
    spread: max - min,
    pairs,
    mixedSign: !verify && min < 0 && max > 0,
    large: !verify && Math.abs(m) > BACKLASH_LARGE_MM,
    scattered: max - min > BACKLASH_SCATTER_MM
  }
}

/**
 * Nominal steps/mm from each platform's steps.g (8 mm lead, 32 microsteps): 800, and 1600 for the
 * v1.5's Z. Null on Custom or an unknown platform: no nominal warning there.
 */
export function nominalStepsForPlatform(platform: string | null | undefined): Record<'X' | 'Y' | 'Z', number> | null {
  switch (platform) {
    case 'v1.5':
      return { X: 800, Y: 800, Z: 1600 }
    case 'v1.6':
    case 'v2.0-milo':
    case 'v2.0-miley':
      return { X: 800, Y: 800, Z: 800 }
    default:
      return null
  }
}

export type NxtBacklashVerdict = {
  verdict: 'pass' | 'tooSmall' | 'tooLarge' | 'unknown'
  /** The M425 value to try instead; null when it passes or can't tell. */
  proposed: number | null
}

/**
 * The Check (M5014 V1) against the measurement, with the dial not moved in between.
 * Residual within 0.01 mm: pass. The same sign as the measurement: compensation too small;
 * the opposite sign: too large ("over-setting pushes the error to the other side").
 */
export function backlashCheckVerdict(measuredM: number, checkM: number, applied: number): NxtBacklashVerdict {
  if (!isFiniteNumber(checkM) || !isFiniteNumber(applied)) return { verdict: 'unknown', proposed: null }
  if (Math.abs(checkM) <= CAL_BACKLASH_PASS_MM) return { verdict: 'pass', proposed: null }
  if (!isFiniteNumber(measuredM) || measuredM === 0) return { verdict: 'unknown', proposed: null }
  if (Math.sign(checkM) === Math.sign(measuredM)) {
    return { verdict: 'tooSmall', proposed: applied + Math.abs(checkM) }
  }
  return { verdict: 'tooLarge', proposed: Math.max(0, applied - Math.abs(checkM)) }
}

/**
 * Is a measured backlash dealt with, so the panel needn't offer it? Yes once the compensation isn't
 * what it was when measured: the measured value was applied, or a better one since (the Check's
 * proposal, a typed value, an M425), which offering the measured value again would only undo.
 */
export function backlashDealtWith(measured: number, before: number, live: number): boolean {
  return Math.abs(live - measured) < 0.0005 || Math.abs(live - before) >= 0.0005
}

/** What a passing Check shows: the pairs' average (which decides) and the largest pair, both unsigned. */
export function backlashCheckFigures(run: { m: number; min: number; max: number }): { avg: number; largest: number } {
  return { avg: Math.abs(run.m), largest: Math.max(Math.abs(run.min), Math.abs(run.max)) }
}

/** What nxtProbeDeflection was measured with (global.nxtProbeDeflectionBasis). */
export type NxtDeflectionBasis = { stepsX: number; stepsY: number; backlashX: number; backlashY: number }

/** Is the deflection still right for the live steps/mm and backlash? */
export function deflectionBasisState(
  basis: NxtDeflectionBasis | null,
  live: NxtDeflectionBasis
): 'notRecorded' | 'current' | 'stale' {
  if (basis == null) return 'notRecorded'
  const stepsOff = (b: number, l: number) => !(Math.abs(l - b) <= DEFLECTION_BASIS_STEPS_REL * Math.abs(b))
  const backlashOff = (b: number, l: number) => !(Math.abs(l - b) <= DEFLECTION_BASIS_BACKLASH_MM + 1e-9)
  const stale =
    stepsOff(basis.stepsX, live.stepsX) ||
    stepsOff(basis.stepsY, live.stepsY) ||
    backlashOff(basis.backlashX, live.backlashX) ||
    backlashOff(basis.backlashY, live.backlashY)
  return stale ? 'stale' : 'current'
}

/** Element i of an OM vector (Array, Map or index-keyed object). */
function omVectorAt(value: unknown, i: number): unknown {
  if (Array.isArray(value)) return value[i]
  if (value instanceof Map) return value.has(i) ? value.get(i) : value.get(String(i))
  if (value != null && typeof value === 'object') return (value as Record<string, unknown>)[String(i)]
  return undefined
}

/** The first n elements of an OM vector when all are finite numbers, else null. */
function omFiniteVector(value: unknown, n: number): number[] | null {
  if (value == null) return null
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const v = omVectorAt(value, i)
    if (typeof v !== 'number' || !Number.isFinite(v)) return null
    out.push(v)
  }
  return out
}

/** global.nxtProbeDeflectionBasis ({stepsX, stepsY, backlashX, backlashY}) as numbers; null if unset or partial. */
export function readDeflectionBasisVector(value: unknown): number[] | null {
  return omFiniteVector(value, 4)
}

export function deflectionBasisFromVector(vec: number[] | null): NxtDeflectionBasis | null {
  if (vec == null || vec.length < 4 || !vec.slice(0, 4).every((v) => Number.isFinite(v))) return null
  return { stepsX: vec[0], stepsY: vec[1], backlashX: vec[2], backlashY: vec[3] }
}

export function deflectionBasisToVector(b: NxtDeflectionBasis): number[] {
  return [b.stepsX, b.stepsY, b.backlashX, b.backlashY]
}

/**
 * The live X and Y steps/mm and backlash from move.axes: the basis of a deflection set now
 * (measured, or typed by the user as right for the machine as it is). Null without X and Y.
 */
export function liveDeflectionBasis(axes: unknown): NxtDeflectionBasis | null {
  const axis = (i: number) => omVectorAt(axes, i) as { stepsPerMm?: unknown; backlash?: unknown } | undefined
  const x = axis(0)
  const y = axis(1)
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const sx = num(x?.stepsPerMm)
  const sy = num(y?.stepsPerMm)
  if (sx == null || sy == null) return null
  return { stepsX: sx, stepsY: sy, backlashX: num(x?.backlash) ?? 0, backlashY: num(y?.backlash) ?? 0 }
}

/** global.nxtCalBlockMm: the block's measured {1 in, 2 in, 3 in} in mm; null if unset or not all > 0. */
export function readBlockSizesMm(value: unknown): number[] | null {
  const vec = omFiniteVector(value, 3)
  return vec != null && vec.every((v) => v > 0) ? vec : null
}

/** A vector of finite numbers for G-code, rounded to 6 decimals: {a, b, c}. */
export function formatCalNumberVector(vec: number[]): string {
  return `{${vec.map((v) => String(roundCalValue(v))).join(', ')}}`
}

export type NxtTypedKind = 'steps' | 'backlash' | 'deflection'

export type NxtTypedChange = {
  refusal: NxtCalNotice | null
  warnings: NxtCalNotice[]
  percentChange: number | null
  delta: number | null
}

/**
 * A value typed into the status table (measured some other way). The same warnings as a
 * measurement, never a refusal except for what RRF rejects: steps/mm <= 0, backlash < 0.
 */
export function typedValueChange(
  kind: NxtTypedKind,
  axis: NxtCalAxisLetter,
  oldV: number | null,
  newV: number,
  nominal: number | null
): NxtTypedChange {
  const warnings: NxtCalNotice[] = []
  const none = (refusal: NxtCalNotice): NxtTypedChange => ({ refusal, warnings, percentChange: null, delta: null })
  if (!isFiniteNumber(newV)) return none({ code: 'notFinite', axis })
  if (kind === 'steps' && !(newV > 0)) return none({ code: 'stepsNotPositive', axis })
  if (kind === 'backlash' && newV < 0) return none({ code: 'backlashNegative', axis })
  if (kind === 'steps' && nominal != null && nominal > 0 && Math.abs(newV / nominal - 1) > CAL_NOMINAL_WARN) {
    warnings.push({ code: 'offNominal', axis, value: nominal })
  }
  if (kind === 'backlash' && newV > BACKLASH_LARGE_MM) warnings.push({ code: 'backlashLarge', axis, value: newV })
  if (kind === 'deflection') {
    const dn = deflectionNotice(axis, newV)
    if (dn) warnings.push(dn)
  }
  const hasOld = oldV != null && isFiniteNumber(oldV)
  return {
    refusal: null,
    warnings,
    percentChange: hasOld && oldV !== 0 ? ((newV - oldV) / oldV) * 100 : null,
    delta: hasOld ? newV - oldV : null
  }
}

/** Step 4, position 1 again: the sizes read the block's sizes within CAL_CHECK_MM. */
export function blockRecheck(
  meas: { x: number; y: number },
  sizes: NxtBlockSizes
): { dX: number; dY: number; ok: boolean } {
  const dX = meas.x - sizes.long
  const dY = meas.y - sizes.short
  return { dX, dY, ok: Math.abs(dX) <= CAL_CHECK_MM && Math.abs(dY) <= CAL_CHECK_MM }
}

/**
 * Step 4, optional: position 1 again at the far corner of the bed. A difference over CAL_CHECK_MM
 * means the screw's lead isn't even along the travel: a note, never a reason to stop Save.
 */
export function farCornerVerdict(
  first: { x: number; y: number },
  far: { x: number; y: number }
): { dX: number; dY: number; differs: Array<'X' | 'Y'> } {
  const dX = far.x - first.x
  const dY = far.y - first.y
  const differs: Array<'X' | 'Y'> = []
  if (Math.abs(dX) > CAL_CHECK_MM) differs.push('X')
  if (Math.abs(dY) > CAL_CHECK_MM) differs.push('Y')
  return { dX, dY, differs }
}

/** Self-test for node/tsx smoke. */
/**
 * The object model gives steps/mm to 2 decimals (799.34 for 799.336). Where the exact value is
 * known (saved or applied) and rounds to the live one, use it, so a proposal scales the real value.
 */
export function exactStepsPerMm(live: number, known: number | null | undefined): number {
  return typeof known === 'number' && Number.isFinite(known) && Math.abs(known - live) <= 0.005 ? known : live
}

export type NxtMeasurementWait = 'result' | 'stopped' | 'running'

/**
 * Where a measuring macro is, for the panel's wait: its global set is the result. Without it, the
 * macro has stopped once the board, seen running, is idle again with no message box open (a
 * cancel or an abort), or the board is halted or off. Before it's seen running, idle means it
 * hasn't started yet.
 */
export function measurementWait(s: {
  hasValue: boolean
  status: string | undefined
  messageBox: boolean
  seenBusy: boolean
}): NxtMeasurementWait {
  if (s.hasValue) return 'result'
  if (s.status === 'halted' || s.status === 'off') return 'stopped'
  if (s.status === 'idle' && !s.messageBox && s.seenBusy) return 'stopped'
  return 'running'
}

/**
 * Steps/mm or backlash applied and not saved: what the panel applied (pending), or an M92 or M425
 * sent by hand. The status table shows them and Save keeps them. The machine's live value decides:
 * - at the pending value: that one, exact (live steps/mm are rounded to 2 decimals, hence tol);
 * - anywhere else but the start value: the live one, sent by hand later;
 * - at the start value (the saved one, see calBaseline): nothing. A pending value the machine no
 *   longer has was set back by hand or lost in a restart, so Save mustn't write it.
 */
export function appliedCalValues<K extends string>(
  live: Partial<Record<K, number | null>>,
  start: Partial<Record<K, number | null>> | null,
  pending: Partial<Record<K, number | null | undefined>>,
  tol: number
): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {}
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
  for (const k of Object.keys({ ...live, ...pending }) as K[]) {
    const v = live[k]
    const p = pending[k]
    const s0 = start?.[k]
    if (num(p) && (!num(v) || Math.abs(v - p) <= tol + 1e-9)) out[k] = p
    else if (num(v) && (num(s0) ? Math.abs(v - s0) > tol : num(p))) out[k] = v
  }
  return out
}

export function runNxtCalibrationMathSelfTest(): void {
  const rough = roughStepsCorrection(800, 100, 99)
  if (!rough.result || Math.abs(rough.result.newSteps - (800 * 100) / 99) > 1e-6) {
    throw new Error('roughStepsCorrection failed')
  }
  const roughNeg = roughStepsCorrection(800, -100, -99)
  if (!roughNeg.result || Math.abs(roughNeg.result.newSteps - (800 * 100) / 99) > 1e-6) {
    throw new Error('roughStepsCorrection negative travel failed')
  }
  const roughSignErr = roughStepsCorrection(800, 100, -99)
  if (roughSignErr.result != null || roughSignErr.errors.length === 0) {
    throw new Error('roughStepsCorrection should reject opposite signs')
  }
  if (!suspectTipDiameterAsRadius(2) || suspectTipDiameterAsRadius(1)) {
    throw new Error('suspectTipDiameterAsRadius threshold failed')
  }
  if (Math.abs(probeTipDiameterMm(1) - 2) > 1e-9 || Math.abs(probeTipDiameterMm(2) - 4) > 1e-9) {
    throw new Error('probeTipDiameterMm failed')
  }
  if (implausibleExternalDeflection(0.1) || !implausibleExternalDeflection(0.6) || !implausibleExternalDeflection(-0.6)) {
    throw new Error('implausibleExternalDeflection should flag |D| over 0.5 mm only')
  }

  // --- Saved steps/backlash vectors (nxtCalSteps / nxtCalBacklash, {X, Y, Z, A}) ---
  const sameCalVec = (a: Array<number | null> | null, b: Array<number | null> | null) =>
    JSON.stringify(a) === JSON.stringify(b)
  if (readCalAxisVector(undefined) !== null || readCalAxisVector(null) !== null) {
    throw new Error('readCalAxisVector: missing global must read as null')
  }
  if (!sameCalVec(readCalAxisVector([799.35, 802.29, null, null]), [799.35, 802.29, null, null])) {
    throw new Error('readCalAxisVector must keep null elements null (not 0)')
  }
  if (readCalAxisVector([null, null, null, null]) !== null) {
    throw new Error('readCalAxisVector: all-null vector must read as null')
  }
  if (!sameCalVec(readCalAxisVector([0.07]), [0.07, null, null, null])) {
    throw new Error('readCalAxisVector must pad short vectors to X, Y, Z, A')
  }
  if (!sameCalVec(readCalAxisVector([1, 2, 3, 4, 5]), [1, 2, 3, 4])) {
    throw new Error('readCalAxisVector must keep only X, Y, Z, A')
  }
  if (!sameCalVec(readCalAxisVector({ 0: 800, 2: 400 }), [800, null, 400, null])) {
    throw new Error('readCalAxisVector must read index-keyed OM objects')
  }
  if (!sameCalVec(readCalAxisVector(new Map([[1, 0.05]])), [null, 0.05, null, null])) {
    throw new Error('readCalAxisVector must read Map OM values')
  }
  if (!sameCalVec(readCalAxisVector([Number.NaN, 'x', 0, null]), [null, null, 0, null])) {
    throw new Error('readCalAxisVector must drop non-finite elements and keep 0')
  }

  if (mergeCalAxisVector(null, {}) !== null) {
    throw new Error('mergeCalAxisVector: nothing saved and nothing pending must stay null')
  }
  if (!sameCalVec(mergeCalAxisVector(null, { X: 799.35 }), [799.35, null, null, null])) {
    throw new Error('mergeCalAxisVector must place X at index 0')
  }
  const savedCal: Array<number | null> = [799.35, null, null, null]
  const mergedCal = mergeCalAxisVector(savedCal, { Y: 802.29, A: 17.5 })
  if (!sameCalVec(mergedCal, [799.35, 802.29, null, 17.5])) {
    throw new Error('mergeCalAxisVector must keep saved axes and add pending ones')
  }
  if (!sameCalVec(savedCal, [799.35, null, null, null])) {
    throw new Error('mergeCalAxisVector must not modify the saved vector')
  }
  if (!sameCalVec(mergeCalAxisVector(savedCal, { X: 800.1 }), [800.1, null, null, null])) {
    throw new Error('mergeCalAxisVector: pending value must replace the saved one')
  }
  if (!sameCalVec(mergeCalAxisVector(savedCal, { Z: Number.NaN }), savedCal)) {
    throw new Error('mergeCalAxisVector must ignore non-finite pending values')
  }

  if (formatCalAxisVector(null) !== 'null') {
    throw new Error('formatCalAxisVector(null) must be null')
  }
  if (formatCalAxisVector([799.35, 802.29, null, null]) !== '{799.35, 802.29, null, null}') {
    throw new Error('formatCalAxisVector must write an RRF array with null for unset axes')
  }
  if (formatCalAxisVector([0, null, null, null]) !== '{0, null, null, null}') {
    throw new Error('formatCalAxisVector must keep a calibrated 0')
  }
  // A regression intercept can come out as 1e-17; RRF must not be handed exponent notation.
  if (formatCalAxisVector([1.3e-17, 799.3512345678, null, 0.0400000001]) !== '{0, 799.351235, null, 0.04}') {
    throw new Error('formatCalAxisVector must round to 6 decimals (no exponent notation)')
  }

  // --- Custom platform: nxtCustom*Steps / *Backlash ---
  if (
    JSON.stringify(NXT_CUSTOM_CAL_KEYS) !==
    JSON.stringify([
      'nxtCustomXSteps', 'nxtCustomYSteps', 'nxtCustomZSteps', 'nxtCustomASteps',
      'nxtCustomXBacklash', 'nxtCustomYBacklash', 'nxtCustomZBacklash', 'nxtCustomABacklash'
    ])
  ) {
    throw new Error('NXT_CUSTOM_CAL_KEYS must list the 8 Custom steps/backlash keys')
  }
  if (customCalPendingKeys({}, {}).length !== 0) {
    throw new Error('customCalPendingKeys: nothing applied must give no keys')
  }
  const customPairs = customCalPendingKeys(
    { X: 799.35, A: 17.5, Z: Number.NaN },
    { Y: 0.07, X: 1.3e-17 }
  )
  if (
    JSON.stringify(customPairs) !==
    JSON.stringify([
      ['nxtCustomXSteps', 799.35],
      ['nxtCustomASteps', 17.5],
      ['nxtCustomXBacklash', 0],
      ['nxtCustomYBacklash', 0.07]
    ])
  ) {
    throw new Error('customCalPendingKeys must map applied axes to nxtCustom keys (finite, 6 decimals)')
  }

  // Configuration form follows a value changed elsewhere (Calibration Save), unless edited since.
  const before = { nxtCustomXSteps: 800, nxtCustomYSteps: 800, nxtCustomXBacklash: null }
  const after = { nxtCustomXSteps: 799.35, nxtCustomYSteps: 801, nxtCustomXBacklash: 0.07 }
  const form: Record<string, unknown> = { nxtCustomXSteps: 800, nxtCustomYSteps: 802, nxtCustomXBacklash: null }
  syncUneditedFromLive(form, before, after, ['nxtCustomXSteps', 'nxtCustomYSteps', 'nxtCustomXBacklash'])
  if (form.nxtCustomXSteps !== 799.35 || form.nxtCustomXBacklash !== 0.07) {
    throw new Error('syncUneditedFromLive must take a changed live value into an unedited field')
  }
  if (form.nxtCustomYSteps !== 802) {
    throw new Error('syncUneditedFromLive must keep a field edited since the last live value')
  }
  const steady: Record<string, unknown> = { nxtCustomXSteps: 802 }
  syncUneditedFromLive(steady, { nxtCustomXSteps: 800 }, { nxtCustomXSteps: 800 }, ['nxtCustomXSteps'])
  if (steady.nxtCustomXSteps !== 802) {
    throw new Error('syncUneditedFromLive must leave fields alone when the live value did not change')
  }

  runBlockAndBacklashSelfTest()
}

/** Block on its side (#22), Z, dial backlash (#23), deflection basis, direct entry. */
function runBlockAndBacklashSelfTest(): void {
  const near = (a: number | null | undefined, b: number, tol = 1e-9): boolean =>
    a != null && Number.isFinite(a) && Math.abs(a - b) <= tol
  const codes = (list: NxtCalNotice[]) => list.map((n) => `${n.code}${n.axis ?? ''}`)
  const sizes = { long: 76.2, short: 25.4 }
  const basis = { stepsX: 799.35, stepsY: 802.29, backlashX: 0.07, backlashY: 0.05, dX: 0.031, dY: 0.221 }
  // Synthetic sizes: an outside size reads k·W − E.
  const place = (kx: number, ky: number, ex: number, ey: number, b = basis) => ({
    p1: { x: kx * 76.2 - ex, y: ky * 25.4 - ey, basis: b },
    p2: { x: kx * 25.4 - ex, y: ky * 76.2 - ey, basis: b }
  })
  const nominal = { x: 800, y: 800 }

  // Two positions recover k, steps/mm (from the basis, not 800) and D = basis D + E/2; k > 1 and k < 1.
  const { p1, p2 } = place(1.0008, 0.9966, 0.04, 0.3)
  const blk = blockCalibration(p1, p2, sizes, { nominal })
  if (blk.refusal != null || !blk.x || !blk.y) throw new Error('blockCalibration refused a good measurement')
  if (!near(blk.x.k, 1.0008, 1e-12) || !near(blk.y.k, 0.9966, 1e-12)) {
    throw new Error('blockCalibration must recover k for X and Y')
  }
  if (!near(blk.x.newSteps, 799.35 * 1.0008) || !near(blk.y.newSteps, 802.29 * 0.9966)) {
    throw new Error('blockCalibration: new steps/mm must be the basis steps/mm × k')
  }
  if (!near(blk.x.newD, 0.031 + 0.02) || !near(blk.y.newD, 0.221 + 0.15)) {
    throw new Error('blockCalibration: new D must be basis D + E/2')
  }
  if (!blk.x.applySteps || !blk.y.applySteps || blk.deflectionLeftOut.length !== 0) {
    throw new Error('blockCalibration: steps/mm over 0.02% must start ticked')
  }
  if (!near(blk.y.percentChange, -0.34, 1e-9)) {
    throw new Error('blockCalibration: percent change mismatch')
  }

  // Positions swapped: k comes out about −1, refused.
  const swapped = blockCalibration(p2, p1, sizes, { nominal })
  if (swapped.refusal?.code !== 'kTooLarge') {
    throw new Error('blockCalibration must refuse positions 1 and 2 swapped')
  }

  // Position 1 only: D = basis D + (W − S)/2, flagged as assuming the steps/mm.
  const one = blockCalibration(p1, null, sizes, { nominal })
  if (one.refusal != null || !one.x || !one.y || !one.positionOneOnly) {
    throw new Error('blockCalibration position 1 only failed')
  }
  if (one.x.k != null || one.x.newSteps != null || one.x.applySteps) {
    throw new Error('blockCalibration position 1 only must not propose steps/mm')
  }
  if (!near(one.x.newD, 0.031 + (76.2 - p1.x) / 2) || !near(one.y.newD, 0.221 + (25.4 - p1.y) / 2)) {
    throw new Error('blockCalibration position 1 only: D = basis D + (W − S)/2')
  }
  if (!codes(one.warnings).includes('assumesSteps')) {
    throw new Error('blockCalibration position 1 only must say it assumes the steps/mm')
  }

  // Guards: over 1% warns, over 3% is refused, more than 1% from nominal warns.
  const w = place(1.015, 1, 0.04, 0.04)
  const warned = blockCalibration(w.p1, w.p2, sizes, { nominal })
  if (warned.refusal != null || !codes(warned.warnings).includes('kLargeX')) {
    throw new Error('blockCalibration must warn, not refuse, over 1%')
  }
  if (!codes(warned.warnings).includes('offNominalX') || codes(warned.warnings).includes('offNominalY')) {
    throw new Error('blockCalibration must warn when steps/mm end up more than 1% from nominal')
  }
  const r = place(1, 1.035, 0.04, 0.04)
  if (blockCalibration(r.p1, r.p2, sizes, { nominal }).refusal?.code !== 'kTooLarge') {
    throw new Error('blockCalibration must refuse over 3%')
  }
  const offNom = place(1, 1, 0.04, 0.04, { ...basis, stepsX: 780 })
  if (!codes(blockCalibration(offNom.p1, offNom.p2, sizes, { nominal }).warnings).includes('offNominalX')) {
    throw new Error('blockCalibration must compare the result with the nominal steps/mm')
  }
  if (codes(blockCalibration(offNom.p1, offNom.p2, sizes, { nominal: null }).warnings).includes('offNominalX')) {
    throw new Error('blockCalibration: no nominal (Custom) means no nominal warning')
  }

  // Bases that differ between the positions are refused.
  const moved = { ...p2, basis: { ...basis, backlashY: 0.08 } }
  if (blockCalibration(p1, moved, sizes, { nominal }).refusal?.code !== 'basisMismatch') {
    throw new Error('blockCalibration must refuse positions measured with different settings')
  }

  // The fixed 0.02% rule.
  const s1 = place(1.00019, 1.00021, 0.04, 0.04)
  const small = blockCalibration(s1.p1, s1.p2, sizes, { nominal })
  if (!small.x?.smallChange || small.x.applySteps || small.y?.smallChange || !small.y?.applySteps) {
    throw new Error('blockCalibration: under 0.02% starts unticked, over 0.02% ticked')
  }

  // Steps/mm unticked: D from the position-1-only sum, averaged; differs from E/2 by (k − 1)·W/2.
  const keep = blockCalibration(p1, p2, sizes, { nominal, applySteps: { x: false, y: true } })
  if (!keep.x || keep.x.applySteps) throw new Error('blockCalibration must honour an unticked steps/mm row')
  if (!near(keep.x.newD, 0.031 + ((76.2 - p1.x) + (25.4 - p2.x)) / 4)) {
    throw new Error('blockCalibration: D for kept steps/mm must use the mean of (W − S)/2')
  }
  if (!near((keep.x.dWithSteps ?? NaN) - keep.x.dKeepSteps, (1.0008 - 1) * 50.8 / 2)) {
    throw new Error('blockCalibration: the two D values must differ by (k − 1)·W/2')
  }
  if (!near(keep.y?.newD, blk.y.newD)) throw new Error('blockCalibration: unticking X must not change Y')

  // Steps/mm ticked with its deflection unticked: out of date.
  const leftOut = blockCalibration(p1, p2, sizes, { nominal, applyDeflection: { x: true, y: false } })
  if (leftOut.deflectionLeftOut.join() !== 'Y') {
    throw new Error('blockCalibration must flag steps/mm applied without its deflection')
  }
  const bothOff = blockCalibration(p1, p2, sizes, {
    nominal,
    applySteps: { y: false },
    applyDeflection: { y: false }
  })
  if (bothOff.deflectionLeftOut.length !== 0) {
    throw new Error('blockCalibration: neither steps/mm nor deflection applied leaves nothing out of date')
  }

  // D outside 0 to 0.5 warns.
  const neg = place(1, 1, -0.2, 0.04)
  if (!codes(blockCalibration(neg.p1, neg.p2, sizes, { nominal }).warnings).includes('deflectionNegativeX')) {
    throw new Error('blockCalibration must warn on a negative deflection')
  }
  const big = place(1, 1, 0.04, 1.2)
  if (!codes(blockCalibration(big.p1, big.p2, sizes, { nominal }).warnings).includes('deflectionLargeY')) {
    throw new Error('blockCalibration must warn on a deflection over 0.5 mm')
  }

  // Z: (top − bed) / height, the same guards and 0.02% rule.
  const z = zCalibration({ top: -9.2 + 1.0003 * 50.8, bed: -9.2 }, 50.8, 800, 800)
  if (z.refusal != null || !near(z.k, 1.0003, 1e-12) || !near(z.newSteps, 800 * 1.0003, 1e-9) || z.smallChange) {
    throw new Error('zCalibration failed')
  }
  if (!zCalibration({ top: 1.00019 * 50.8, bed: 0 }, 50.8, 800, 800).smallChange) {
    throw new Error('zCalibration: under 0.02% must be a small change')
  }
  if (zCalibration({ top: 1.00021 * 50.8, bed: 0 }, 50.8, 800, 800).smallChange) {
    throw new Error('zCalibration: over 0.02% must not be a small change')
  }
  if (zCalibration({ top: 1.04 * 50.8, bed: 0 }, 50.8, 800, 800).refusal?.code !== 'kTooLarge') {
    throw new Error('zCalibration must refuse over 3%')
  }
  if (!codes(zCalibration({ top: 50.8, bed: 0 }, 50.8, 1600, 800).warnings).includes('offNominalZ')) {
    throw new Error('zCalibration must compare with the nominal')
  }

  // Dial backlash: the mean (not the max) of B − A; mixed sign only without verify.
  const dial = dialBacklash([{ a: 0, b: 0.07 }, { a: 0.01, b: 0.09 }, { a: 0.02, b: 0.01 }], false)
  if (!dial || !near(dial.m, (0.07 + 0.08 - 0.01) / 3, 1e-12) || !near(dial.backlash, dial.m, 1e-12)) {
    throw new Error('dialBacklash must use the mean of B − A')
  }
  if (!dial.mixedSign || !dial.scattered || dial.large) {
    throw new Error('dialBacklash mixed sign / spread flags failed')
  }
  const dialNeg = dialBacklash([{ a: 0.08, b: 0 }, { a: 0.075, b: 0 }], false)
  if (!dialNeg || !near(dialNeg.backlash, 0.0775, 1e-12) || dialNeg.m > 0 || dialNeg.mixedSign) {
    throw new Error('dialBacklash: backlash is |m| whichever way the dial counts')
  }
  const dialV = dialBacklash([{ a: 0, b: 0.004 }, { a: 0, b: -0.003 }], true)
  if (!dialV || dialV.mixedSign || dialV.scattered) throw new Error('dialBacklash: verify ignores mixed sign')
  const dialBig = dialBacklash([{ a: 0, b: 0.06 }, { a: 0, b: 0.061 }], false)
  if (!dialBig?.large || dialBig.scattered) throw new Error('dialBacklash: over 0.05 is large')
  if (dialBacklash([{ a: 0, b: 0.05 }, { a: 0, b: 0.05 }], false)?.large) {
    throw new Error('dialBacklash: 0.05 itself is not large')
  }
  if (dialBacklash([], false) != null || dialBacklash([{ a: 0, b: Number.NaN }], false) != null) {
    throw new Error('dialBacklash must reject missing readings')
  }

  // Check verdict: same sign as the measurement → too small; opposite → too large.
  // Passes under half a 0.01 mm division: one pair of three a division off, not all three.
  const pass = backlashCheckVerdict(0.072, 0.01 / 3, 0.072)
  if (pass.verdict !== 'pass' || pass.proposed != null) throw new Error('backlashCheckVerdict pass band')
  // M425 0.02 too high read as −0.01 on a 0.01 mm dial (bench, 2026-12-12) mustn't pass.
  const onBand = backlashCheckVerdict(0.072, -0.01, 0.092)
  if (onBand.verdict !== 'tooLarge' || !near(onBand.proposed, 0.082)) {
    throw new Error('backlashCheckVerdict: a full 0.01 mm division off must not pass')
  }
  const tooSmall = backlashCheckVerdict(0.072, 0.02, 0.05)
  if (tooSmall.verdict !== 'tooSmall' || !near(tooSmall.proposed, 0.07)) {
    throw new Error('backlashCheckVerdict: same sign must mean too small')
  }
  const tooLarge = backlashCheckVerdict(0.072, -0.02, 0.092)
  if (tooLarge.verdict !== 'tooLarge' || !near(tooLarge.proposed, 0.072)) {
    throw new Error('backlashCheckVerdict: opposite sign must mean too large')
  }
  if (!near(backlashCheckVerdict(0.072, -0.02, 0.01).proposed, 0)) {
    throw new Error('backlashCheckVerdict must not propose a negative M425')
  }
  // A passing Check shows the average (which decides) and the largest pair, both unsigned:
  // one pair of three a 0.01 mm division off passes and says so.
  const figs = backlashCheckFigures({ m: -0.01 / 3, min: -0.01, max: 0 })
  if (!near(figs.avg, 0.01 / 3) || !near(figs.largest, 0.01)) {
    throw new Error('backlashCheckFigures: the average and the largest pair, both unsigned')
  }
  if (backlashCheckVerdict(-0.07, -0.02, 0.05).verdict !== 'tooSmall') {
    throw new Error('backlashCheckVerdict: a dial counting the other way must still give too small')
  }
  if (backlashCheckVerdict(0, 0.02, 0).verdict !== 'unknown') {
    throw new Error('backlashCheckVerdict: no measured sign means no verdict')
  }

  // Deflection basis.
  const live = { stepsX: 799.35, stepsY: 802.29, backlashX: 0.07, backlashY: 0.05 }
  if (deflectionBasisState(null, live) !== 'notRecorded') throw new Error('deflectionBasisState null')
  if (deflectionBasisState({ ...live }, live) !== 'current') throw new Error('deflectionBasisState equal')
  if (deflectionBasisState({ ...live, stepsY: 802.29 * 1.0002 }, live) !== 'stale') {
    throw new Error('deflectionBasisState: steps/mm 0.02% off must be stale')
  }
  if (deflectionBasisState({ ...live, stepsX: 799.35 * 1.00005 }, live) !== 'current') {
    throw new Error('deflectionBasisState: steps/mm 0.005% off must still be current')
  }
  if (deflectionBasisState({ ...live, backlashX: 0.073 }, live) !== 'stale') {
    throw new Error('deflectionBasisState: backlash 0.003 off must be stale')
  }
  if (deflectionBasisState({ ...live, backlashY: 0.051 }, live) !== 'current') {
    throw new Error('deflectionBasisState: backlash 0.001 off must still be current')
  }

  // Direct entry: warnings, never refusals, except what RRF rejects.
  const typed = (kind: NxtTypedKind, v: number, old = 800, nom: number | null = 800) =>
    typedValueChange(kind, 'X', old, v, nom)
  if (typed('steps', 0).refusal?.code !== 'stepsNotPositive' || typed('steps', -1).refusal == null) {
    throw new Error('typedValueChange must refuse steps/mm <= 0')
  }
  if (typed('steps', Number.NaN).refusal?.code !== 'notFinite') throw new Error('typedValueChange NaN')
  if (typed('backlash', -0.01, 0.07, null).refusal?.code !== 'backlashNegative') {
    throw new Error('typedValueChange must refuse a negative backlash')
  }
  const tBig = typed('steps', 2000)
  if (tBig.refusal != null || !codes(tBig.warnings).includes('offNominalX')) {
    throw new Error('typedValueChange: a large but valid steps/mm warns, not refused')
  }
  if (!near(typed('steps', 799.5, 799.35).percentChange, ((799.5 - 799.35) / 799.35) * 100)) {
    throw new Error('typedValueChange percent change')
  }
  if (!codes(typed('backlash', 0.2, 0.07, null).warnings).includes('backlashLargeX')) {
    throw new Error('typedValueChange must warn on a large backlash')
  }
  if (!codes(typed('deflection', 0.6, 0.03, null).warnings).includes('deflectionLargeX')) {
    throw new Error('typedValueChange must warn on a large deflection')
  }
  const tNeg = typed('deflection', -0.01, 0.03, null)
  if (tNeg.refusal != null || !codes(tNeg.warnings).includes('deflectionNegativeX')) {
    throw new Error('typedValueChange: a negative deflection warns, not refused')
  }

  // Step 4: position 1 again, and the far corner.
  if (!blockRecheck({ x: 76.218, y: 25.382 }, sizes).ok || blockRecheck({ x: 76.222, y: 25.4 }, sizes).ok) {
    throw new Error('blockRecheck: 0.02 mm band')
  }
  const fcPass = farCornerVerdict({ x: 76.2, y: 25.4 }, { x: 76.218, y: 25.382 })
  if (fcPass.differs.length !== 0 || !near(fcPass.dX, 0.018, 1e-9)) throw new Error('farCornerVerdict pass')
  if (farCornerVerdict({ x: 76.2, y: 25.4 }, { x: 76.2, y: 25.422 }).differs.join() !== 'Y') {
    throw new Error('farCornerVerdict must name the axis over 0.02 mm')
  }
  // M5014 gives only the summary; it must classify the same as the pairs.
  const pairsRes = dialBacklash([{ a: 0, b: 0.068 }, { a: 0.001, b: 0.074 }, { a: -0.002, b: 0.073 }], false)
  const sumRes = dialBacklashFromSummary({ m: (0.068 + 0.073 + 0.075) / 3, min: 0.068, max: 0.075, pairs: 3 }, false)
  if (!pairsRes || !sumRes || !near(pairsRes.m, sumRes.m, 1e-12) || pairsRes.spread !== sumRes.spread || sumRes.large !== true) {
    throw new Error('dialBacklashFromSummary must match dialBacklash')
  }
  const mixed = dialBacklashFromSummary({ m: 0.01, min: -0.01, max: 0.03, pairs: 3 }, false)
  if (!mixed || !mixed.mixedSign || dialBacklashFromSummary({ m: 0.01, min: -0.01, max: 0.03, pairs: 3 }, true)?.mixedSign) {
    throw new Error('dialBacklashFromSummary: mixed signs warn on a measurement, not on a Check')
  }
  if (dialBacklashFromSummary({ m: 0.01, min: 0.02, max: 0.01, pairs: 3 }, false) !== null) {
    throw new Error('dialBacklashFromSummary: min above max is not a result')
  }
  if (nominalStepsForPlatform('v1.5')?.Z !== 1600 || nominalStepsForPlatform('v2.0-miley')?.Y !== 800) {
    throw new Error('nominalStepsForPlatform: steps.g values')
  }
  if (nominalStepsForPlatform('custom') !== null || nominalStepsForPlatform(null) !== null) {
    throw new Error('nominalStepsForPlatform: no nominal on Custom')
  }

  // The object model gives steps/mm to 2 decimals: use the exact value we know when it rounds to it.
  if (exactStepsPerMm(799.34, 799.336) !== 799.336 || exactStepsPerMm(799.34, null) !== 799.34) {
    throw new Error('exactStepsPerMm: the known value when it rounds to the live one')
  }
  if (exactStepsPerMm(799.34, 798.79) !== 799.34 || exactStepsPerMm(799.34, 799.346) !== 799.34) {
    throw new Error('exactStepsPerMm: the live value when the known one is different')
  }

  // A measuring macro is finished when its global is set, or when the board went busy and is
  // back to idle with no message box open (it stopped without a result).
  const mw = (hasValue: boolean, status: string | undefined, messageBox: boolean, seenBusy: boolean) =>
    measurementWait({ hasValue, status, messageBox, seenBusy })
  if (mw(true, 'busy', false, true) !== 'result' || mw(true, 'idle', false, false) !== 'result') {
    throw new Error('measurementWait: the global set is the result')
  }
  if (mw(false, 'idle', false, true) !== 'stopped' || mw(false, 'idle', false, false) !== 'running') {
    throw new Error('measurementWait: idle only counts once the macro was seen running')
  }
  if (mw(false, 'idle', true, true) !== 'running' || mw(false, 'busy', false, true) !== 'running') {
    throw new Error('measurementWait: a message box or a busy board is still running')
  }
  if (mw(false, 'halted', false, true) !== 'stopped' || mw(false, 'off', false, false) !== 'stopped') {
    throw new Error('measurementWait: a halted or switched-off board has stopped')
  }

  // Steps/mm and backlash applied here, or changed since the start by hand (M92 / M425), are kept by Save.
  const applied = (what: string, got: object, want: object) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      throw new Error(`appliedCalValues: ${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)
    }
  }
  const start = { X: 798.79, Y: 798.84, Z: 798.7 }
  const now = { X: 798.79, Y: 798.95, Z: 798.7 }
  applied('only the changed axis', appliedCalValues(now, start, {}, 0.005), { Y: 798.95 })
  applied('the exact value, not the rounded live one', appliedCalValues(now, start, { Y: 798.945 }, 0.005), { Y: 798.945 })
  applied('M425 by hand', appliedCalValues({ X: 0.14, Y: 0.08 }, { X: 0, Y: 0.08 }, {}, 0.0005), { X: 0.14 })
  applied('M425 by hand after an Apply', appliedCalValues({ X: 0.072 }, { X: 0.14 }, { X: 0.067 }, 0.0005), { X: 0.072 })
  applied('set back to the saved value by hand after an Apply', appliedCalValues({ X: 0.072 }, { X: 0.072 }, { X: 0.1 }, 0.0005), {})
  applied('A, which has no start value', appliedCalValues({ A: 88.89 }, start, { A: 88.8889 }, 0.005), { A: 88.8889 })
  applied('A by hand after an Apply', appliedCalValues({ A: 90 }, start, { A: 88.8889 }, 0.005), { A: 90 })
  applied('no live value yet', appliedCalValues({}, start, { X: 799 }, 0.005), { X: 799 })
  applied('no start values (older nxt.g)', appliedCalValues(now, null, { X: 798.786 }, 0.005), { X: 798.786 })

  // The measured backlash is offered until the compensation has changed, not again after a better value.
  for (const [what, measured, before, live, want] of [
    ['just measured', 0.067, 0.14, 0.14, false],
    ['applied', 0.067, 0.14, 0.067, true],
    ["the Check's proposal or a typed value applied after it", 0.067, 0.14, 0.072, true],
    ['already the value in use', 0.067, 0.067, 0.067, true]
  ] as Array<[string, number, number, number, boolean]>) {
    if (backlashDealtWith(measured, before, live) !== want) throw new Error(`backlashDealtWith: ${what}`)
  }
}
