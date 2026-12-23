/**
 * Which output switches the motor / VFD contactor (Machine Power), decided as M80.9 and
 * M81.9 decide it on the board (#170):
 *
 * - RRF's ATX power port when one is set up (`state.atxPowerPort`), as the RRF-Configs
 *   Safety Net estop.g does with `M81 C"relayctr"`: switched with M80 / M81.
 * - Otherwise gpOut `nxtRelayID`, as the board pack sets up on a Scylla
 *   (`M950 P5 C"PD_5"`), when that port exists: switched with M42.
 * - Otherwise nothing.
 *
 * `nxtRelayID` can name a port that doesn't exist: Configuration used to save 5 on every
 * Scylla, also where estop.g had set the relay up as ATX, and M42 on a missing port does
 * nothing.
 */

export type NxtMachinePowerRoute = { kind: 'atx' } | { kind: 'gpout'; id: number }

/** The parts of the object model's `state` this reads. */
export interface NxtMachinePowerState {
  atxPowerPort?: unknown
  atxPower?: unknown
  gpOut?: ReadonlyArray<{ pwm?: unknown } | null | undefined> | null
}

function hasAtxPort(state: NxtMachinePowerState | null | undefined): boolean {
  const port = state?.atxPowerPort
  return port !== null && port !== undefined && port !== ''
}

/** The relay to switch, or null when there's none. */
export function machinePowerRoute(
  state: NxtMachinePowerState | null | undefined,
  relayId: unknown
): NxtMachinePowerRoute | null {
  if (hasAtxPort(state)) {
    return { kind: 'atx' }
  }
  if (typeof relayId !== 'number' || !Number.isInteger(relayId) || relayId < 0) {
    return null
  }
  const gpOut = state?.gpOut
  if (!Array.isArray(gpOut) || relayId >= gpOut.length || gpOut[relayId] == null) {
    return null
  }
  return { kind: 'gpout', id: relayId }
}

/** True when the relay is on. */
export function machinePowerOn(
  state: NxtMachinePowerState | null | undefined,
  route: NxtMachinePowerRoute | null
): boolean {
  if (route == null) {
    return false
  }
  if (route.kind === 'atx') {
    return state?.atxPower === true
  }
  const pwm = state?.gpOut?.[route.id]?.pwm
  return typeof pwm === 'number' && pwm > 0
}

/** The G-code that switches the relay on or off. */
export function machinePowerCode(route: NxtMachinePowerRoute, on: boolean): string {
  if (route.kind === 'atx') {
    return on ? 'M80' : 'M81'
  }
  return `M42 P${route.id} S${on ? 1 : 0}`
}

/**
 * The E-stop, read as M80.9 and nxt-relay.g read it (#180): gpIn `input` reads `pressedValue`
 * while the E-stop is pressed. nxt-estop.g.example uses gpIn 0; an estop.g with M950 J1, as
 * in RRF-Configs, uses gpIn 1. 'missing' when that input isn't set up; 'none' for input -1.
 */
export type NxtEstopState = 'pressed' | 'released' | 'missing' | 'none'

/** nxtEstopInput as the macros take it: an integer, else gpIn 0. Below 0 means none. */
export function normalizeEstopInput(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) ? v : 0
}

/** nxtEstopPressed as the UI keeps it: 0 or 1, else 1. */
export function normalizeEstopPressed(v: unknown): 0 | 1 {
  return v === 0 ? 0 : 1
}

export function estopState(
  gpIn: ReadonlyArray<{ value?: unknown } | null | undefined> | null | undefined,
  input: unknown,
  pressedValue: unknown
): NxtEstopState {
  const id = normalizeEstopInput(input)
  if (id < 0) {
    return 'none'
  }
  const pin = Array.isArray(gpIn) ? gpIn[id] : undefined
  if (pin == null) {
    return 'missing'
  }
  return pin.value === normalizeEstopPressed(pressedValue) ? 'pressed' : 'released'
}

/** Self-test, run by dist/check-machine-power.mjs. Throws on the first failure. */
export function runNxtMachinePowerSelfTest(): void {
  const want = (got: unknown, exp: unknown, why: string) => {
    if (JSON.stringify(got) !== JSON.stringify(exp)) {
      throw new Error(`${why}: got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`)
    }
  }
  const atxOn: NxtMachinePowerState = {
    atxPowerPort: '(relayctr,relay)',
    atxPower: true,
    gpOut: [null, { pwm: 0 }, null, null, { pwm: 0 }]
  }
  const atxOff: NxtMachinePowerState = { ...atxOn, atxPower: false }
  const packOff: NxtMachinePowerState = {
    atxPowerPort: null,
    atxPower: null,
    gpOut: [{ pwm: 0 }, { pwm: 0 }, { pwm: 0 }, { pwm: 0 }, { pwm: 0 }, { pwm: 0 }]
  }
  const packOn: NxtMachinePowerState = {
    ...packOff,
    gpOut: [{ pwm: 0 }, { pwm: 0 }, { pwm: 0 }, { pwm: 0 }, { pwm: 0 }, { pwm: 1 }]
  }
  const none: NxtMachinePowerState = { atxPowerPort: null, atxPower: null, gpOut: [null, { pwm: 0 }] }

  // RRF-Configs Safety Net (ATX on relayctr), with the 5 Configuration used to save.
  const atx = machinePowerRoute(atxOn, 5)
  want(atx, { kind: 'atx' }, 'ATX port + nxtRelayID 5 with no gpOut 5 → ATX')
  want(machinePowerRoute(atxOn, null), { kind: 'atx' }, 'ATX port, no nxtRelayID → ATX')
  want(machinePowerOn(atxOn, atx), true, 'ATX on')
  want(machinePowerOn(atxOff, atx), false, 'ATX off')
  want(machinePowerCode({ kind: 'atx' }, true), 'M80', 'ATX on code')
  want(machinePowerCode({ kind: 'atx' }, false), 'M81', 'ATX off code')
  // ATX wins even when a gpOut is at nxtRelayID.
  want(machinePowerRoute({ ...packOff, atxPowerPort: 'relayctr' }, 5), { kind: 'atx' }, 'ATX port + gpOut 5 → ATX')

  // Board pack relay on gpOut 5.
  const gp = machinePowerRoute(packOff, 5)
  want(gp, { kind: 'gpout', id: 5 }, 'no ATX + gpOut 5 → gpOut 5')
  want(machinePowerOn(packOff, gp), false, 'gpOut 5 off')
  want(machinePowerOn(packOn, gp), true, 'gpOut 5 on')
  want(machinePowerCode({ kind: 'gpout', id: 5 }, true), 'M42 P5 S1', 'gpOut on code')
  want(machinePowerCode({ kind: 'gpout', id: 5 }, false), 'M42 P5 S0', 'gpOut off code')

  // Nothing to switch.
  want(machinePowerRoute(none, 5), null, 'no ATX, gpOut 5 past the end → none')
  want(machinePowerRoute(none, 0), null, 'no ATX, gpOut 0 empty → none')
  want(machinePowerRoute(none, null), null, 'no ATX, no nxtRelayID → none')
  want(machinePowerRoute(packOff, -1), null, 'nxtRelayID -1 → none')
  want(machinePowerRoute(packOff, '5'), null, 'nxtRelayID not a number → none')
  want(machinePowerRoute({ ...packOff, atxPowerPort: '' }, null), null, 'empty ATX port name → none')
  want(machinePowerRoute(undefined, 5), null, 'no object model yet → none')
  want(machinePowerOn(atxOn, null), false, 'no relay is never on')

  // E-stop input (#180).
  const j1 = [null, { value: 1 }]
  want(estopState([{ value: 1 }], 0, 1), 'pressed', 'gpIn 0 reads 1, pressed reads 1')
  want(estopState([{ value: 0 }], 0, 1), 'released', 'gpIn 0 reads 0, pressed reads 1')
  want(estopState(j1, 1, 1), 'pressed', 'M950 J1 config, gpIn 1 pressed')
  want(estopState(j1, 0, 1), 'missing', 'gpIn 0 not set up (M950 J1 config)')
  want(estopState([{ value: 0 }], 0, 0), 'pressed', 'reads 0 when pressed: 0 → pressed')
  want(estopState([{ value: 1 }], 0, 0), 'released', 'reads 0 when pressed: 1 → released')
  want(estopState([{ value: 1 }], -1, 1), 'none', 'input -1 → none')
  want(estopState([{ value: 1 }], null, 1), 'pressed', 'input null → gpIn 0')
  want(estopState([{ value: 1 }], undefined, undefined), 'pressed', 'settings not there yet → gpIn 0, reads 1')
  want(estopState([{ value: 1 }], 0, 2), 'pressed', 'pressed value not 0 or 1 → 1')
  want(estopState(undefined, 0, 1), 'missing', 'no gpIn in the object model → missing')
  want(estopState([{ value: 1 }], 5, 1), 'missing', 'gpIn past the end → missing')
  want(normalizeEstopInput(1.5), 0, 'input not an integer → 0')
  want(normalizeEstopPressed('0'), 1, 'pressed value "0" (a string) → 1')
}
