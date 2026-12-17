/**
 * The commands Configuration sends to change a probe's pin (#133).
 *
 * "Invert pin" and choosing a probe number send M558 with the probe's type and pin.
 * RRF then deletes the probe and builds a new one with its defaults
 * (EndstopsManager::HandleM558, ZProbe::SetDefaults): dive heights, speeds, travel
 * speed, touches, tolerance, recovery time and the heater setting, and G31's
 * trigger height, X/Y offsets and threshold. So the M558 carries the probe's other
 * settings from the object model, and a G31 puts its G31 values back.
 *
 * Not carried over: G31's temperature compensation (the object model doesn't
 * report its sensor) and offsets for axes other than X and Y.
 */

export type NxtProbeRoleHint = 'touch' | 'toolsetter'

/** The parts of an object-model sensors.probes entry the commands use. */
export type NxtProbeOmSettings = {
  type?: unknown
  diveHeights?: unknown
  speeds?: unknown
  travelSpeed?: unknown
  maxProbeCount?: unknown
  tolerance?: unknown
  recoveryTime?: unknown
  disablesHeaters?: unknown
  offsets?: unknown
  triggerHeight?: unknown
  threshold?: unknown
}

export type NxtProbePinCommands =
  /** Send these in order: M558, then G31 when the probe already exists. */
  | { kind: 'ok'; commands: string[] }
  /** The probe exists but this setting can't be read: send nothing, or it's reset. */
  | { kind: 'unreadable'; field: string }

/** M558 pin argument with optional active-low invert (`!` prefix). */
export function formatProbeM558Pin(pinLiteral: string, invert: boolean): string {
  const bare = String(pinLiteral).trim().replace(/^!+/, '')
  return invert ? `!${bare}` : bare
}

/**
 * RRF M558 requires P (probe type) whenever the probe is (re)configured.
 * Prefer live OM type; else role/index defaults (touch=P5, toolsetter=P8).
 */
export function resolveProbeM558Type(
  omType: number | null | undefined,
  probeIndex: number,
  roleHint?: NxtProbeRoleHint | null
): number {
  if (omType != null && omType >= 5 && omType <= 11) {
    return omType
  }
  if (roleHint === 'toolsetter' || probeIndex === 1) {
    return 8
  }
  if (roleHint === 'touch' || probeIndex === 0) {
    return 5
  }
  return 8
}

/** Up to 3 decimals, no trailing zeros (the object model rounds these to 1–3). */
function fmt(x: number): string {
  return String(Number(x.toFixed(3)))
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function numList(v: unknown, min: number): number[] | null {
  if (v == null || typeof (v as ArrayLike<unknown>).length !== 'number') {
    return null
  }
  const list = Array.from(v as ArrayLike<unknown>).map(num)
  return list.length >= min && list.every((x) => x !== null) ? (list as number[]) : null
}

export function buildProbePinCommands(opts: {
  probeId: number
  pinLiteral: string
  invert: boolean
  roleHint?: NxtProbeRoleHint | null
  /** The probe's object-model entry, or null when RRF has no probe with that number. */
  probe: NxtProbeOmSettings | null | undefined
}): NxtProbePinCommands {
  const { probeId, probe } = opts
  const type = resolveProbeM558Type(num(probe?.type), probeId, opts.roleHint ?? null)
  const head = `M558 K${probeId} P${type} C"${formatProbeM558Pin(opts.pinLiteral, opts.invert)}"`
  if (probe == null) {
    // A new probe: there are no settings to keep.
    return { kind: 'ok', commands: [head] }
  }

  const dive = numList(probe.diveHeights, 1)
  if (dive == null) return { kind: 'unreadable', field: 'dive height' }
  const speeds = numList(probe.speeds, 2)
  if (speeds == null || speeds.some((s) => s <= 0)) return { kind: 'unreadable', field: 'probing speeds' }
  const travel = num(probe.travelSpeed)
  if (travel == null || travel <= 0) return { kind: 'unreadable', field: 'travel speed' }
  const touches = num(probe.maxProbeCount)
  if (touches == null || touches < 1 || !Number.isInteger(touches)) {
    return { kind: 'unreadable', field: 'number of touches' }
  }
  const tolerance = num(probe.tolerance)
  if (tolerance == null || tolerance < 0) return { kind: 'unreadable', field: 'tolerance' }
  const recovery = num(probe.recoveryTime)
  if (recovery == null || recovery < 0) return { kind: 'unreadable', field: 'recovery time' }
  if (typeof probe.disablesHeaters !== 'boolean') return { kind: 'unreadable', field: 'heater setting' }
  const offsets = numList(probe.offsets, 2)
  if (offsets == null) return { kind: 'unreadable', field: 'X/Y offsets' }
  const trigger = num(probe.triggerHeight)
  if (trigger == null) return { kind: 'unreadable', field: 'trigger height' }
  const threshold = num(probe.threshold)
  if (threshold == null) return { kind: 'unreadable', field: 'threshold' }

  const h = dive.length < 2 || dive[1] === dive[0] ? fmt(dive[0]) : `${fmt(dive[0])}:${fmt(dive[1])}`
  const m558 =
    `${head} H${h} F${speeds.map(fmt).join(':')} T${fmt(travel)} A${touches} S${fmt(tolerance)}` +
    ` R${fmt(recovery)} B${probe.disablesHeaters ? 1 : 0}`
  const g31 = `G31 K${probeId} P${Math.round(threshold)} X${fmt(offsets[0])} Y${fmt(offsets[1])} Z${fmt(trigger)}`
  return { kind: 'ok', commands: [m558, g31] }
}

export function runNxtProbeM558SelfTest(): void {
  // The Miley's probes as RRF 3.7.1 reports them (2026-12-14).
  const touch: NxtProbeOmSettings = {
    type: 5,
    diveHeights: [2.0, 2.0],
    speeds: [200.0, 50.0],
    travelSpeed: 1200.0,
    maxProbeCount: 3,
    tolerance: 0.01,
    recoveryTime: 0,
    disablesHeaters: false,
    offsets: [0, 0, -0.7],
    triggerHeight: 0.7,
    threshold: 500
  }
  const toolsetter: NxtProbeOmSettings = {
    ...touch,
    type: 8,
    diveHeights: [8.0, 8.0],
    speeds: [800.0, 400.0],
    travelSpeed: 2500.0
  }
  const cmds = (o: Parameters<typeof buildProbePinCommands>[0]) => JSON.stringify(buildProbePinCommands(o))
  const want = (got: string, exp: NxtProbePinCommands, why: string) => {
    if (got !== JSON.stringify(exp)) {
      throw new Error(`buildProbePinCommands: ${why} (got ${got})`)
    }
  }

  want(
    cmds({ probeId: 0, pinLiteral: 'PE_15', invert: true, roleHint: 'touch', probe: touch }),
    {
      kind: 'ok',
      commands: ['M558 K0 P5 C"!PE_15" H2 F200:50 T1200 A3 S0.01 R0 B0', 'G31 K0 P500 X0 Y0 Z0.7']
    },
    'touch probe inverted keeps its settings'
  )
  want(
    cmds({ probeId: 1, pinLiteral: '!PE_7', invert: false, roleHint: 'toolsetter', probe: toolsetter }),
    {
      kind: 'ok',
      commands: ['M558 K1 P8 C"PE_7" H8 F800:400 T2500 A3 S0.01 R0 B0', 'G31 K1 P500 X0 Y0 Z0.7']
    },
    'toolsetter not inverted keeps its settings, and a "!" in the pinmap pin is dropped'
  )

  // Every setting that M558 and G31 reset is sent.
  const ok = buildProbePinCommands({ probeId: 0, pinLiteral: 'PE_15', invert: false, probe: touch })
  const letters = (line: string) => line.split(' ').slice(1).map((w) => w[0]).sort().join('')
  if (ok.kind !== 'ok' || letters(ok.commands[0]) !== 'ABCFHKPRST' || letters(ok.commands[1]) !== 'KPXYZ') {
    throw new Error(`buildProbePinCommands: must send M558 K P C H F T A S R B and G31 K P X Y Z (got ${JSON.stringify(ok)})`)
  }

  want(
    cmds({
      probeId: 2,
      pinLiteral: 'PB_1',
      invert: false,
      probe: {
        ...touch,
        type: 11,
        diveHeights: [5, 1.5],
        speeds: [300, 60, 1000],
        recoveryTime: 0.5,
        disablesHeaters: true,
        offsets: [-12.5, 3.25, -1.234],
        triggerHeight: 1.234,
        threshold: 250.4
      }
    }),
    {
      kind: 'ok',
      commands: ['M558 K2 P11 C"PB_1" H5:1.5 F300:60:1000 T1200 A3 S0.01 R0.5 B1', 'G31 K2 P250 X-12.5 Y3.25 Z1.234']
    },
    'two dive heights, three speeds, recovery time, heaters off and offsets all carry over'
  )

  // No probe with that number yet: type and pin only, as before.
  want(
    cmds({ probeId: 1, pinLiteral: 'PE_7', invert: true, roleHint: 'toolsetter', probe: null }),
    { kind: 'ok', commands: ['M558 K1 P8 C"!PE_7"'] },
    'a new probe gets type and pin only'
  )

  // A setting that can't be read: send nothing rather than reset it.
  for (const [field, bad, name] of [
    ['speeds', undefined, 'probing speeds'],
    ['speeds', [200], 'probing speeds'],
    ['speeds', [200, 0], 'probing speeds'],
    ['diveHeights', [], 'dive height'],
    ['travelSpeed', NaN, 'travel speed'],
    ['maxProbeCount', 0, 'number of touches'],
    ['tolerance', null, 'tolerance'],
    ['recoveryTime', -1, 'recovery time'],
    ['disablesHeaters', undefined, 'heater setting'],
    ['offsets', [0], 'X/Y offsets'],
    ['triggerHeight', '0.7', 'trigger height'],
    ['threshold', undefined, 'threshold']
  ] as const) {
    want(
      cmds({ probeId: 0, pinLiteral: 'PE_15', invert: true, probe: { ...touch, [field]: bad } }),
      { kind: 'unreadable', field: name },
      `${field} = ${JSON.stringify(bad)} → unreadable`
    )
  }
}
