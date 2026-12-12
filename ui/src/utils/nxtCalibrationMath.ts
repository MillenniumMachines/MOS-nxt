/**
 * Calibration formulas from docs/CALIBRATION.md (steps, backlash, deflection).
 * Commanded/actual/measured may be signed (e.g. negative axis travel or machine coords).
 *
 * Locked 1-2-3 block orientation (all XYZ / A setups):
 *   3″ (76.2 mm) parallel to machine X
 *   2″ (50.8 mm) parallel to machine Y
 *   1″ (25.4 mm) parallel to machine Z (height)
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

export type Nxt123FacePairId = '1x2' | '1x3' | '2x3'

export const NXT_123_FACE_PAIRS: Record<
  Nxt123FacePairId,
  { dim1: number; dim2: number; labelKey: string }
> = {
  '1x2': { dim1: NXT_123_BLOCK_MM.inch1, dim2: NXT_123_BLOCK_MM.inch2, labelKey: 'pair1x2' },
  '1x3': { dim1: NXT_123_BLOCK_MM.inch1, dim2: NXT_123_BLOCK_MM.inch3, labelKey: 'pair1x3' },
  '2x3': { dim1: NXT_123_BLOCK_MM.inch2, dim2: NXT_123_BLOCK_MM.inch3, labelKey: 'pair2x3' }
}

export type Nxt123FaceId = '1' | '2' | '3'

export const NXT_123_FACES: Record<Nxt123FaceId, { mm: number; labelKey: string }> = {
  '1': { mm: NXT_123_BLOCK_MM.inch1, labelKey: 'face1' },
  '2': { mm: NXT_123_BLOCK_MM.inch2, labelKey: 'face2' },
  '3': { mm: NXT_123_BLOCK_MM.inch3, labelKey: 'face3' }
}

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

/**
 * Per-axis defaults for the locked orientation (3″ along X, 2″ along Y, 1″ along Z).
 * Phase 2 pairs include the axis primary length for dual-dimension work.
 */
export const NXT_123_AXIS_DEFAULTS: Record<
  NxtCalAxisLetter,
  {
    primaryFace: Nxt123FaceId
    primaryMm: number
    facePair: Nxt123FacePairId
    /** Phase 1 commanded travel (mm); A uses degrees for rotary steps math. */
    p1Commanded: number
  }
> = {
  X: {
    primaryFace: '3',
    primaryMm: NXT_123_BLOCK_MM.inch3,
    facePair: '2x3',
    p1Commanded: NXT_123_BLOCK_MM.inch3
  },
  Y: {
    primaryFace: '2',
    primaryMm: NXT_123_BLOCK_MM.inch2,
    facePair: '1x2',
    p1Commanded: NXT_123_BLOCK_MM.inch2
  },
  Z: {
    primaryFace: '1',
    primaryMm: NXT_123_BLOCK_MM.inch1,
    facePair: '1x2',
    p1Commanded: NXT_123_BLOCK_MM.inch1
  },
  A: {
    primaryFace: '3',
    primaryMm: NXT_123_BLOCK_MM.inch3,
    facePair: '2x3',
    p1Commanded: 90
  }
}

export function nxt123DefaultsForAxis(axis: NxtCalAxisLetter) {
  return NXT_123_AXIS_DEFAULTS[axis]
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

export function dualDimensionStepsCorrection(
  currentSteps: number,
  actual1: number,
  actual2: number,
  measured1: number,
  measured2: number
): { result: StepsCorrectionResult | null; errors: string[]; warnings: CalibrationWarn[] } {
  const errors: string[] = []
  const warnings: CalibrationWarn[] = []
  if (!(currentSteps > 0)) errors.push('Current steps must be > 0')
  for (const [label, n] of [
    ['Actual 1', actual1],
    ['Actual 2', actual2],
    ['Measured 1', measured1],
    ['Measured 2', measured2]
  ] as const) {
    if (!isFiniteNumber(n)) errors.push(`${label} must be a finite number (may be negative)`)
  }
  if (errors.length) return { result: null, errors, warnings }

  const dActual = actual2 - actual1
  const dMeasured = measured2 - measured1
  if (dActual === 0) errors.push('Actual span (size2 − size1) must be non-zero')
  if (dMeasured === 0) errors.push('Measured span must be non-zero')
  if (errors.length) return { result: null, errors, warnings }

  if (Math.sign(dActual) !== Math.sign(dMeasured)) {
    errors.push('Actual and measured spans must have the same sign — check face order')
    return { result: null, errors, warnings }
  }

  // Long measured span ⇒ M92 too low ⇒ increase steps
  const ratio = dMeasured / dActual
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

export function backlashFromMeans(meanPositive: number, meanNegative: number): number {
  // Same surface, opposite free-space approach directions: deflection/tip cancel
  // in the difference after G6512 compensation; separation ≈ backlash.
  // Not valid as |leftFace − rightFace| on a solid block (that is a span).
  return Math.abs(meanPositive - meanNegative)
}

export function meanOf(samples: number[]): number | null {
  if (!samples.length) return null
  const sum = samples.reduce((a, b) => a + b, 0)
  return sum / samples.length
}

/** External span from two opposing face contacts on one block dimension. */
export function spanFromFaces(left: number, right: number): number {
  return Math.abs(right - left)
}

/**
 * External span shortfall Δ = actual − measured.
 * With G6512 tip on: Δ = 2[(R − R_true) + (D_phys − D)].
 */
export function externalSpanShortfall(measured: number, actual: number): number {
  return actual - measured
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

/**
 * Advice for a negative proposed deflection (probe measured larger than nominal).
 * Pass null for an axis that is not being evaluated (manual single-axis path).
 * Returns null when neither value is negative.
 */
export function negativeDeflectionHint(dx: number | null, dy: number | null): string | null {
  const xNeg = dx != null && Number.isFinite(dx) && dx < 0
  const yNeg = dy != null && Number.isFinite(dy) && dy < 0
  if (!xNeg && !yNeg) return null
  if (xNeg && yNeg) {
    return (
      'Both axes probed larger than nominal (negative deflection). ' +
      'Check the configured tip radius first.'
    )
  }
  const axis = xNeg ? 'X' : 'Y'
  const other = xNeg ? dy : dx
  if (other == null) {
    return (
      `${axis} probed larger than nominal (negative deflection). ` +
      `Check the tip radius, then the backlash (M425) and steps/mm (M92) for ${axis}, before applying.`
    )
  }
  return (
    `${axis} probed larger than nominal (negative deflection) while the other axis probed at or under nominal. ` +
    `A tip radius error moves both axes the same way, so it alone does not explain one short and one long axis. ` +
    `Check M425 and M92 for ${axis} before applying.`
  )
}

export function suspectTipDiameterAsRadius(
  tipRadiusMm: number,
  thresholdMm: number = SUSPECT_TIP_DIAMETER_AS_RADIUS_MM
): boolean {
  return Number.isFinite(tipRadiusMm) && tipRadiusMm >= thresholdMm
}

/**
 * Equivalent tip-radius overstatement if shortfall were pure tip error (D≈D_phys):
 *   R_ε ≈ Δ / 2
 */
export function tipRadiusErrorFromShortfall(
  delta: number,
  assumedPhysD = 0
): number {
  return delta / 2 - assumedPhysD
}

/**
 * External-block residual deflection update (XY spans — Phase 1 / M5017).
 * Span identity (G6512 tip on): S = L + 2(R_true − R) + 2(D − D_phys).
 * With tip correct: measured ≈ actual − 2×D_residual →
 *   newD = currentD + (actual − measured) / 2
 *
 * Not used for Z: Z deflection is discarded for now (G6512 Z = raw trigger).
 * G6512 Z does not apply tip radius or deflection.
 */
export function deflectionFromSpan(
  measured: number,
  actual: number,
  currentDeflection = 0
): { result: number | null; errors: string[]; warnings: CalibrationWarn[] } {
  const errors: string[] = []
  const warnings: CalibrationWarn[] = []
  if (!isFiniteNumber(measured)) errors.push('Measured span must be a finite number')
  if (!isFiniteNumber(actual)) errors.push('Actual span must be a finite number')
  if (!isFiniteNumber(currentDeflection)) errors.push('Current deflection must be a finite number')
  if (errors.length) return { result: null, errors, warnings }

  const next = currentDeflection + (actual - measured) / 2
  if (next < 0) {
    warnings.push(
      'Computed deflection is negative — check tip radius, span entries, or approach setup'
    )
  } else if (implausibleExternalDeflection(next)) {
    warnings.push(
      'Computed deflection is implausibly large — check tip radius (radius, not diameter)'
    )
  }
  return { result: next, errors, warnings }
}

export function stdDev(samples: number[]): number | null {
  if (samples.length < 2) return null
  const m = meanOf(samples)
  if (m == null) return null
  const v = samples.reduce((acc, x) => acc + (x - m) ** 2, 0) / (samples.length - 1)
  return Math.sqrt(v)
}

export type TravelLeg = { commanded: number; measured: number }

/**
 * Default leadscrew pitch for Millennium Machines linear axes (TR8×8 = 8 mm/rev).
 * Travel calibration legs are 1× / 2× / 3× this lead.
 */
export const DEFAULT_LEAD_SCREW_MM = 8

/** Commanded travel distances for Phase 1 / G9000: [lead, 2×lead, 3×lead]. */
export function travelCommandedLegs(
  leadMm: number = DEFAULT_LEAD_SCREW_MM
): [number, number, number] {
  return [leadMm, leadMm * 2, leadMm * 3]
}

/**
 * Nominal steps/mm hint for a leadscrew axis:
 * (motorSteps × microsteps × gear) / leadMm
 * e.g. 200 × 32 × 1 / 8 = 800
 */
export function nominalStepsPerMm(
  microsteps: number,
  gear = 1,
  leadMm: number = DEFAULT_LEAD_SCREW_MM,
  motorSteps = 200
): number {
  if (!(microsteps > 0) || !(gear > 0) || !(leadMm > 0) || !(motorSteps > 0)) {
    return NaN
  }
  return (motorSteps * microsteps * gear) / leadMm
}

/**
 * Convert dial/probe residual after zero → away D → return into measured travel.
 * R > 0 means ended short of the zeroed surface; measured = commanded − R.
 * Used by M5014 (manual) and G9000 (probe) before classifyTravelCalibration.
 */
export function measuredFromResidual(commanded: number, residual: number): number {
  return commanded - residual
}

/**
 * G9000 probe travel residual on one face (same geometric approach twice).
 * R = (hit1 − hit0) × dirToward, with dirToward = ±1 toward the surface.
 *
 * Same approach direction + speed ⇒ tip radius and stylus deflection cancel in R.
 * With mechanical backlash b and no M425: hit1 ≈ hit0 + dirToward×b ⇒ R ≈ b > 0
 * (machine reads past the true surface on the second hit after reversing onto it).
 */
export function probeTravelResidual(
  hit0: number,
  hit1: number,
  dirToward: 1 | -1
): number {
  return (hit1 - hit0) * dirToward
}

export type TravelClassification = {
  kind: 'backlash' | 'steps' | 'mixed'
  errors: number[]
  absErrors: number[]
  errorRange: number
  meanAbsError: number
  relativeErrors: number[]
  relativeRange: number
  proposedBacklash: number | null
  proposedStepsRatio: number | null
  proposedNewSteps: number | null
  summary: string
  warnings: CalibrationWarn[]
}

/** Max spread of |error| (mm) to treat as near-constant → backlash. */
const BACKLASH_ABS_RANGE_MM = 0.05
/** Ignore tiny intercept when error is mostly distance-proportional. */
const BACKLASH_INTERCEPT_MIN_MM = 0.005

/**
 * Least-squares fit: error ≈ c + k × commanded.
 * c is the distance-independent lost motion (backlash); k absorbs growth with travel
 * (e.g. the extra residual often seen on the 24 mm leg).
 */
export function fitTravelErrorVsDistance(
  legs: TravelLeg[],
  errors: number[]
): { intercept: number; slope: number } {
  const n = legs.length
  if (n < 2 || errors.length !== n) {
    return { intercept: 0, slope: 0 }
  }
  let sumD = 0
  let sumE = 0
  let sumDD = 0
  let sumDE = 0
  for (let i = 0; i < n; i++) {
    const d = legs[i].commanded
    const e = errors[i]
    sumD += d
    sumE += e
    sumDD += d * d
    sumDE += d * e
  }
  const denom = n * sumDD - sumD * sumD
  const slope = Math.abs(denom) < 1e-12 ? 0 : (n * sumDE - sumD * sumE) / denom
  const intercept = (sumE - slope * sumD) / n
  return { intercept, slope }
}

/**
 * Classify travel results (M5014 / G9000) — typically TR8x8 legs 8/16/24.
 * Round-trip / same-face tests isolate lost motion (backlash), not steps/mm.
 * M425 proposal uses the constant intercept of error-vs-distance — not mean |error| —
 * so a larger residual on the longest leg does not inflate backlash.
 * Never proposes M92 — use Phase 3 dual-dimension spans for steps.
 */
export function classifyTravelCalibration(
  legs: TravelLeg[],
  _currentSteps: number
): TravelClassification {
  const warnings: CalibrationWarn[] = []
  if (legs.length < 2) {
    return {
      kind: 'mixed',
      errors: [],
      absErrors: [],
      errorRange: 0,
      meanAbsError: 0,
      relativeErrors: [],
      relativeRange: 0,
      proposedBacklash: null,
      proposedStepsRatio: null,
      proposedNewSteps: null,
      summary: 'Need at least two travel legs',
      warnings
    }
  }

  const errors = legs.map((l: TravelLeg) => l.measured - l.commanded)
  const absErrors = errors.map((e: number) => Math.abs(e))
  const meanAbsError = absErrors.reduce((a: number, b: number) => a + b, 0) / absErrors.length
  const errorRange = Math.max(...absErrors) - Math.min(...absErrors)

  const relativeErrors = legs.map((l: TravelLeg) =>
    l.commanded !== 0 ? (l.measured - l.commanded) / l.commanded : 0
  )
  const relativeRange = Math.max(...relativeErrors) - Math.min(...relativeErrors)

  const { intercept, slope } = fitTravelErrorVsDistance(legs, errors)
  const dMin = Math.min(...legs.map((l: TravelLeg) => l.commanded))
  const dMax = Math.max(...legs.map((l: TravelLeg) => l.commanded))
  const distanceComponent = Math.abs(slope) * (dMax - dMin)
  const constantLost = Math.abs(intercept)

  const constantLike =
    errorRange <= BACKLASH_ABS_RANGE_MM && distanceComponent <= BACKLASH_ABS_RANGE_MM

  const proposedStepsRatio = null
  const proposedNewSteps = null
  let proposedBacklash: number | null = constantLost
  if (!constantLike && constantLost < BACKLASH_INTERCEPT_MIN_MM) {
    proposedBacklash = null
  }

  let kind: TravelClassification['kind'] = 'mixed'
  let summary: string
  const legLabel = legs.map((l: TravelLeg) => String(l.commanded)).join('/')
  if (constantLike) {
    kind = 'backlash'
    summary =
      `About ${constantLost.toFixed(4)} mm lost on every return: backlash (M425)` +
      ` [errors at ${legLabel} mm: ${errors.map((e: number) => e.toFixed(3)).join(', ')}]`
  } else {
    kind = 'mixed'
    const cStr = constantLost.toFixed(4)
    const dStr = distanceComponent.toFixed(4)
    summary =
      `About ${cStr} mm of backlash plus ${dStr} mm that grows with distance. ` +
      `Backlash (M425) uses the constant part only; use Phase 3 for steps/mm` +
      ` [errors at ${legLabel} mm: ${errors.map((e: number) => e.toFixed(3)).join(', ')}]`
  }

  if (meanAbsError > (SOFT_PCT_WARN / 100) * DEFAULT_LEAD_SCREW_MM) {
    warnings.push('Large average travel error. Check the probe or dial setup before applying backlash.')
  }
  if (distanceComponent > BACKLASH_ABS_RANGE_MM || relativeRange > 0.05) {
    warnings.push(
      'The error grows with distance. Only the constant part is used for backlash; use Phase 3 for steps/mm.'
    )
  }

  return {
    kind,
    errors,
    absErrors,
    errorRange,
    meanAbsError,
    relativeErrors,
    relativeRange,
    proposedBacklash,
    proposedStepsRatio,
    proposedNewSteps,
    summary,
    warnings
  }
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
/** Step 4: position 1 again, and the far corner, agree within this (mm). */
export const CAL_CHECK_MM = 0.01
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
  if (Math.abs(checkM) <= CAL_CHECK_MM) return { verdict: 'pass', proposed: null }
  if (!isFiniteNumber(measuredM) || measuredM === 0) return { verdict: 'unknown', proposed: null }
  if (Math.sign(checkM) === Math.sign(measuredM)) {
    return { verdict: 'tooSmall', proposed: applied + Math.abs(checkM) }
  }
  return { verdict: 'tooLarge', proposed: Math.max(0, applied - Math.abs(checkM)) }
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

/** Step 4, position 1 again: the sizes read the block's sizes within 0.01 mm. */
export function blockRecheck(
  meas: { x: number; y: number },
  sizes: NxtBlockSizes
): { dX: number; dY: number; ok: boolean } {
  const dX = meas.x - sizes.long
  const dY = meas.y - sizes.short
  return { dX, dY, ok: Math.abs(dX) <= CAL_CHECK_MM && Math.abs(dY) <= CAL_CHECK_MM }
}

/**
 * Step 4, optional: position 1 again at the far corner of the bed. A difference over 0.01 mm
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
export function runNxtCalibrationMathSelfTest(): void {
  const rough = roughStepsCorrection(800, 100, 99)
  if (!rough.result || Math.abs(rough.result.newSteps - (800 * 100) / 99) > 1e-6) {
    throw new Error('roughStepsCorrection failed')
  }
  const roughNeg = roughStepsCorrection(800, -100, -99)
  if (!roughNeg.result || Math.abs(roughNeg.result.newSteps - (800 * 100) / 99) > 1e-6) {
    throw new Error('roughStepsCorrection negative travel failed')
  }
  const dual = dualDimensionStepsCorrection(800, 25.4, 50.8, 25.5, 51.0)
  if (!dual.result) throw new Error('dualDimensionStepsCorrection failed')
  const expected = (800 * (51.0 - 25.5)) / (50.8 - 25.4)
  if (Math.abs(dual.result.newSteps - expected) > 1e-6) {
    throw new Error('dualDimensionStepsCorrection value mismatch')
  }
  const dualLong = dualDimensionStepsCorrection(800, 25.4, 50.8, 50.8, 101.6)
  if (!dualLong.result || Math.abs(dualLong.result.newSteps - 1600) > 1e-6) {
    throw new Error('dualDimensionStepsCorrection 2x long should double steps')
  }
  const dualNeg = dualDimensionStepsCorrection(800, -50.8, -25.4, -51.0, -25.5)
  if (!dualNeg.result || Math.abs(dualNeg.result.newSteps - expected) > 1e-6) {
    throw new Error('dualDimensionStepsCorrection negative coords failed')
  }
  const dualSignErr = dualDimensionStepsCorrection(800, 25.4, 50.8, 25.5, -51.0)
  if (dualSignErr.result != null || dualSignErr.errors.length === 0) {
    throw new Error('dualDimensionStepsCorrection should reject opposite span signs')
  }
  const roughSignErr = roughStepsCorrection(800, 100, -99)
  if (roughSignErr.result != null || roughSignErr.errors.length === 0) {
    throw new Error('roughStepsCorrection should reject opposite signs')
  }
  if (Math.abs(spanFromFaces(0, 76.2) - 76.2) > 1e-9) {
    throw new Error('spanFromFaces failed')
  }
  if (Math.abs(backlashFromMeans(10.05, 10.0) - 0.05) > 1e-9) {
    throw new Error('backlashFromMeans failed')
  }
  const defl0 = deflectionFromSpan(76.15, 76.2, 0)
  if (!defl0.result || Math.abs(defl0.result - 0.025) > 1e-9) {
    throw new Error('deflectionFromSpan external first-cal failed')
  }
  const deflRecheck = deflectionFromSpan(76.2, 76.2, 0.025)
  if (!deflRecheck.result || Math.abs(deflRecheck.result - 0.025) > 1e-9) {
    throw new Error('deflectionFromSpan residual recheck failed')
  }
  const deflBad = deflectionFromSpan(76.3, 76.2, 0)
  if (!deflBad.result || deflBad.result >= 0 || deflBad.warnings.length === 0) {
    throw new Error('deflectionFromSpan should warn on negative result')
  }
  const hintY = negativeDeflectionHint(0.1017, -0.2625)
  if (!hintY || !hintY.includes('Y') || !hintY.includes('M425') || !hintY.includes('M92')) {
    throw new Error('negativeDeflectionHint should flag Y with M425/M92')
  }
  const hintX = negativeDeflectionHint(-0.2625, 0.1017)
  if (!hintX || !hintX.includes('X')) {
    throw new Error('negativeDeflectionHint should flag X')
  }
  const hintBoth = negativeDeflectionHint(-0.05, -0.04)
  if (!hintBoth || !hintBoth.includes('tip radius')) {
    throw new Error('negativeDeflectionHint both negative should mention tip radius')
  }
  if (negativeDeflectionHint(0.02, 0.03) !== null || negativeDeflectionHint(null, null) !== null) {
    throw new Error('negativeDeflectionHint should be null without a negative value')
  }
  const hintXOnly = negativeDeflectionHint(-0.01, null)
  if (!hintXOnly || !hintXOnly.includes('X') || !hintXOnly.includes('M425')) {
    throw new Error('negativeDeflectionHint manual X failed')
  }
  const hintYOnly = negativeDeflectionHint(null, -0.01)
  if (!hintYOnly || !hintYOnly.includes('Y')) {
    throw new Error('negativeDeflectionHint manual Y failed')
  }
  // Confirmed diameter-as-radius case: R=2, R_true=1, spans 73.466 / 48.265
  const dxRun = externalSpanShortfall(73.466, NXT_123_BLOCK_MM.inch3)
  const dyRun = externalSpanShortfall(48.265, NXT_123_BLOCK_MM.inch2)
  if (Math.abs(dxRun - 2.734) > 1e-9 || Math.abs(dyRun - 2.535) > 1e-9) {
    throw new Error('externalSpanShortfall M5017 sample mismatch')
  }
  const tipShare = 2 * (2 - 1) // 2×R_ε for R=2 vs R_true=1
  if (Math.abs(tipShare - 2) > 1e-9) {
    throw new Error('tip shortfall share should be 2 mm')
  }
  const leftoverDx = tipRadiusErrorFromShortfall(dxRun - tipShare)
  const leftoverDy = tipRadiusErrorFromShortfall(dyRun - tipShare)
  if (Math.abs(leftoverDx - 0.367) > 1e-9 || Math.abs(leftoverDy - 0.2675) > 1e-9) {
    throw new Error('leftover D after tip peel mismatch')
  }
  if (!suspectTipDiameterAsRadius(2) || suspectTipDiameterAsRadius(1)) {
    throw new Error('suspectTipDiameterAsRadius threshold failed')
  }
  if (Math.abs(probeTipDiameterMm(1) - 2) > 1e-9 || Math.abs(probeTipDiameterMm(2) - 4) > 1e-9) {
    throw new Error('probeTipDiameterMm failed')
  }
  const deflModest = deflectionFromSpan(76.0, 76.2, 0)
  if (
    !deflModest.result ||
    Math.abs(deflModest.result - 0.1) > 1e-9 ||
    implausibleExternalDeflection(deflModest.result) ||
    deflModest.warnings.some((w: string) => w.includes('implausibly'))
  ) {
    throw new Error('deflectionFromSpan should not warn under 0.5 mm')
  }
  const deflHuge = deflectionFromSpan(73.466, 76.2, 0)
  if (
    !deflHuge.result ||
    !implausibleExternalDeflection(deflHuge.result) ||
    deflHuge.warnings.length === 0
  ) {
    throw new Error('deflectionFromSpan should warn on implausible D')
  }
  if (NXT_123_FACE_PAIRS['1x2'].dim1 !== 25.4 || NXT_123_FACES['3'].mm !== 76.2) {
    throw new Error('1-2-3 block constants mismatch')
  }
  const legs = travelCommandedLegs()
  if (legs[0] !== 8 || legs[1] !== 16 || legs[2] !== 24) {
    throw new Error('travelCommandedLegs TR8x8 mismatch')
  }
  if (Math.abs(nominalStepsPerMm(32) - 800) > 1e-9) {
    throw new Error('nominalStepsPerMm 32µstep TR8x8 should be 800')
  }
  if (
    NXT_123_AXIS_DEFAULTS.X.primaryMm !== 76.2 ||
    NXT_123_AXIS_DEFAULTS.Y.primaryMm !== 50.8 ||
    NXT_123_AXIS_DEFAULTS.Z.primaryMm !== 25.4
  ) {
    throw new Error('1-2-3 axis orientation defaults mismatch')
  }

  const bl = classifyTravelCalibration(
    [
      { commanded: 8, measured: 8.3 },
      { commanded: 16, measured: 16.3 },
      { commanded: 24, measured: 24.3 }
    ],
    800
  )
  if (bl.kind !== 'backlash') throw new Error('classifyTravelCalibration expected backlash')
  if (bl.proposedNewSteps != null) {
    throw new Error('classifyTravelCalibration must not propose steps')
  }
  if (bl.proposedBacklash == null || Math.abs(bl.proposedBacklash - 0.3) > 1e-6) {
    throw new Error('classifyTravelCalibration backlash proposal failed')
  }

  // Constant 0.20 mm + slope −0.005 mm/mm → residuals grow on longer legs.
  // mean |error| = 0.28; M425 must use intercept 0.20, not the mean.
  const split = classifyTravelCalibration(
    [
      { commanded: 8, measured: 7.76 },
      { commanded: 16, measured: 15.72 },
      { commanded: 24, measured: 23.68 }
    ],
    800
  )
  if (split.kind !== 'mixed') throw new Error('classifyTravelCalibration expected mixed (distance term)')
  if (split.proposedNewSteps != null) {
    throw new Error('classifyTravelCalibration mixed must not propose steps')
  }
  if (split.proposedBacklash == null || Math.abs(split.proposedBacklash - 0.2) > 1e-3) {
    throw new Error(
      `classifyTravelCalibration must propose intercept backlash (~0.2), got ${split.proposedBacklash}`
    )
  }
  if (Math.abs(split.meanAbsError - 0.28) > 1e-6) {
    throw new Error('classifyTravelCalibration meanAbsError sanity failed')
  }

  const mixed = classifyTravelCalibration(
    [
      { commanded: 8, measured: 8.2 },
      { commanded: 16, measured: 16.8 },
      { commanded: 24, measured: 24.4 }
    ],
    800
  )
  if (mixed.kind !== 'mixed') throw new Error('classifyTravelCalibration expected mixed')
  if (mixed.proposedNewSteps != null) {
    throw new Error('classifyTravelCalibration mixed must not propose steps')
  }
  // Must not equal naive mean |error| when distance term dominates the spread.
  const mixedMean = (0.2 + 0.8 + 0.4) / 3
  if (mixed.proposedBacklash != null && Math.abs(mixed.proposedBacklash - mixedMean) < 1e-9) {
    throw new Error('classifyTravelCalibration must not use mean |error| as M425 when mixed')
  }

  if (Math.abs(measuredFromResidual(16, 0.2) - 15.8) > 1e-9) {
    throw new Error('measuredFromResidual failed')
  }
  if (Math.abs(measuredFromResidual(8, -0.1) - 8.1) > 1e-9) {
    throw new Error('measuredFromResidual negative residual failed')
  }

  // --- Probe travel backlash (G9000 identity) ---
  // dir=+1: after reverse onto face, hit1 ≈ hit0 + b
  const bProbe = 0.05
  const hit0 = 100
  const rPos = probeTravelResidual(hit0, hit0 + bProbe, 1)
  if (Math.abs(rPos - bProbe) > 1e-9) {
    throw new Error('probeTravelResidual +dir should equal backlash')
  }
  const rNeg = probeTravelResidual(hit0, hit0 - bProbe, -1)
  if (Math.abs(rNeg - bProbe) > 1e-9) {
    throw new Error('probeTravelResidual -dir should equal backlash')
  }
  // Stylus deflection shifts both hits equally → cancels in R
  const deflShift = 0.03
  const rDefl = probeTravelResidual(hit0 - deflShift, hit0 + bProbe - deflShift, 1)
  if (Math.abs(rDefl - bProbe) > 1e-9) {
    throw new Error('probeTravelResidual must cancel common-mode deflection')
  }
  const g9000Legs = [8, 16, 24].map((D) => ({
    commanded: D,
    measured: measuredFromResidual(D, rPos)
  }))
  const g9000Cls = classifyTravelCalibration(g9000Legs, 800)
  if (g9000Cls.kind !== 'backlash') {
    throw new Error('G9000-style constant residual should classify as backlash')
  }
  if (g9000Cls.proposedBacklash == null || Math.abs(g9000Cls.proposedBacklash - bProbe) > 1e-6) {
    throw new Error('G9000-style classify must propose |R| as M425')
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
  const pass = backlashCheckVerdict(0.072, 0.008, 0.072)
  if (pass.verdict !== 'pass' || pass.proposed != null) throw new Error('backlashCheckVerdict pass band')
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
  if (!blockRecheck({ x: 76.208, y: 25.392 }, sizes).ok || blockRecheck({ x: 76.212, y: 25.4 }, sizes).ok) {
    throw new Error('blockRecheck: 0.01 mm band')
  }
  const fcPass = farCornerVerdict({ x: 76.2, y: 25.4 }, { x: 76.208, y: 25.392 })
  if (fcPass.differs.length !== 0 || !near(fcPass.dX, 0.008, 1e-9)) throw new Error('farCornerVerdict pass')
  if (farCornerVerdict({ x: 76.2, y: 25.4 }, { x: 76.2, y: 25.412 }).differs.join() !== 'Y') {
    throw new Error('farCornerVerdict must name the axis over 0.01 mm')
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
}
