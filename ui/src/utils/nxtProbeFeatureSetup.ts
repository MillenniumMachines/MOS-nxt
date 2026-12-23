/**
 * What the touch probe and toolsetter switches in Configuration need (#190).
 *
 * A switch only needs what's entered in Configuration: the sensor, and the probe's tip radius.
 * The probe's deflection and the toolsetter's position are measured in Calibration, which needs
 * the switches on (M5016 needs both), so they can't be needed to turn them on. Until they're
 * measured, M4006 stops jobs without a deflection, and a tool change without a toolsetter
 * position sets Z by hand (tpost.g, G37.1).
 */
import { isFactoryZeroDeflection } from './nxtUserVarsPersistence'

export interface NxtProbeFeatureSetup {
  /** The switch can be turned on. */
  canTurnOn: boolean
  /** The value measured after turning it on is there. */
  measured: boolean
  /** The hint under the switch. */
  hint: string
}

function setup(missing: string[], measured: boolean, next: string): NxtProbeFeatureSetup {
  if (missing.length > 0) {
    return { canTurnOn: false, measured, hint: `Needs: ${missing.join(', ')}` }
  }
  return { canTurnOn: true, measured, hint: measured ? 'Setup complete' : next }
}

/** nxtProbeDeflection {X, Y, Z} measured or typed: not null, partial or the factory zero. */
export function probeDeflectionIsSet(d: number[] | null | undefined): boolean {
  return d != null && d.length >= 3 && d.slice(0, 3).every((n) => Number.isFinite(n)) && !isFactoryZeroDeflection(d)
}

export function toolSetterPositionIsSet(p: number[] | null | undefined): boolean {
  return Array.isArray(p) && p.length === 3 && p.every((n) => Number.isFinite(n))
}

export function touchProbeSetup(d: {
  nxtTouchProbeID: number | null
  nxtProbeTipRadius: number | null
  nxtProbeDeflection: number[] | null
}): NxtProbeFeatureSetup {
  const missing: string[] = []
  if (d.nxtTouchProbeID === null) missing.push('probe sensor')
  if (d.nxtProbeTipRadius === null || d.nxtProbeTipRadius === 0) missing.push('tip radius')
  return setup(
    missing,
    probeDeflectionIsSet(d.nxtProbeDeflection),
    "Once it's on, measure the deflection in Calibration. Jobs don't start until it's measured."
  )
}

export function toolSetterSetup(d: {
  nxtToolSetterID: number | null
  nxtToolSetterPos: number[] | null
}): NxtProbeFeatureSetup {
  return setup(
    d.nxtToolSetterID === null ? ['toolsetter sensor'] : [],
    toolSetterPositionIsSet(d.nxtToolSetterPos),
    "Once it's on, set the position. With the touch probe on, datum setup in Calibration (step 0) measures it."
  )
}

/** Self-test, run by dist/check-probe-first-setup.mjs. Throws on the first failure. */
export function runNxtProbeFeatureSetupSelfTest(): void {
  const want = (got: unknown, exp: unknown, why: string) => {
    if (JSON.stringify(got) !== JSON.stringify(exp)) {
      throw new Error(`${why}: got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`)
    }
  }
  const state = (s: NxtProbeFeatureSetup) => [s.canTurnOn, s.measured]
  const probe = { nxtTouchProbeID: 0, nxtProbeTipRadius: 1, nxtProbeDeflection: null as number[] | null }
  const setter = { nxtToolSetterID: 1, nxtToolSetterPos: null as number[] | null }

  // A new install: sensors and tip radius entered, nothing measured yet.
  want(state(touchProbeSetup(probe)), [true, false], 'new install, touch probe')
  want(state(toolSetterSetup(setter)), [true, false], 'new install, toolsetter')
  // nxt-vars.g's default, and what G6511 leaves when nothing was measured.
  want(state(touchProbeSetup({ ...probe, nxtProbeDeflection: [0, 0, 0] })), [true, false], 'factory zero deflection')
  // Measured.
  want(touchProbeSetup({ ...probe, nxtProbeDeflection: [0.03, 0.02, 0] }).hint, 'Setup complete', 'probe measured')
  want(state(touchProbeSetup({ ...probe, nxtProbeDeflection: [0.03, 0, 0] })), [true, true], 'one axis measured')
  want(toolSetterSetup({ ...setter, nxtToolSetterPos: [10, 20, -50] }).hint, 'Setup complete', 'toolsetter measured')
  want(state(toolSetterSetup({ ...setter, nxtToolSetterPos: [0, 0, 0] })), [true, true], 'position 0, 0, 0 is a position')
  // Still needed in Configuration.
  want(touchProbeSetup({ ...probe, nxtTouchProbeID: null, nxtProbeTipRadius: null }).hint, 'Needs: probe sensor, tip radius', 'nothing entered')
  want(state(touchProbeSetup({ ...probe, nxtProbeTipRadius: 0 })), [false, false], 'tip radius 0')
  want(state(touchProbeSetup({ ...probe, nxtTouchProbeID: null, nxtProbeDeflection: [0.03, 0.02, 0] })), [false, true], 'no sensor')
  want(toolSetterSetup({ ...setter, nxtToolSetterID: null }).hint, 'Needs: toolsetter sensor', 'no toolsetter sensor')
  // Partial or bad vectors aren't measured.
  want(state(touchProbeSetup({ ...probe, nxtProbeDeflection: [0.03, NaN, 0] })), [true, false], 'NaN deflection')
  want(state(toolSetterSetup({ ...setter, nxtToolSetterPos: [10, 20] })), [true, false], 'position without Z')
}
