/**
 * Where a probe's pin polarity comes from at boot (#69).
 *
 * Configuration's "Invert pin (active low)" checkboxes send M558 at once and save
 * nxtTouchProbeInvert / nxtToolSetterInvert. At boot only the board pack's
 * touchprobe.g / toolsetter.g read those, and the pack's entry.g runs
 * 0:/sys/touchprobe.g / 0:/sys/toolsetter.g instead when that file exists (every
 * MillenniumOS migration has a toolsetter.g). Without the board pack the machine's
 * own config sets the pin. nxt-user-board.g counts as the pack: it runs a pack entry.g.
 */

export type NxtProbeRole = 'touch' | 'toolsetter'

/** The 0:/sys file the board pack's entry.g runs instead of its own, per probe. */
export const NXT_PROBE_OVERRIDE_FILE: Readonly<Record<NxtProbeRole, string>> = {
  touch: 'touchprobe.g',
  toolsetter: 'toolsetter.g'
}

export type NxtProbePolarityBootSource =
  /** The board pack applies the saved setting. */
  | { kind: 'setting' }
  /** The board pack runs this 0:/sys file instead, so the setting is lost at restart. */
  | { kind: 'file'; path: string }
  /** No board pack at boot: the machine config sets the pin. */
  | { kind: 'machineConfig' }
  /** 0:/sys couldn't be listed. */
  | { kind: 'unknown' }

/**
 * @param packEntry   global.nxtBoardPackEntry (set by the pack loader; missing when no pack loaded)
 * @param sysFileNames names in 0:/sys, or null when the listing failed
 */
export function probePolarityBootSource(opts: {
  role: NxtProbeRole
  packEntry: unknown
  sysFileNames: readonly string[] | null
}): NxtProbePolarityBootSource {
  const entry = typeof opts.packEntry === 'string' ? opts.packEntry.trim() : ''
  if (entry === '') {
    return { kind: 'machineConfig' }
  }
  if (opts.sysFileNames == null) {
    return { kind: 'unknown' }
  }
  const file = NXT_PROBE_OVERRIDE_FILE[opts.role]
  // RRF's FAT names are case-insensitive (fileexists() in entry.g matches any case).
  if (opts.sysFileNames.some((n) => n.toLowerCase() === file)) {
    return { kind: 'file', path: `0:/sys/${file}` }
  }
  return { kind: 'setting' }
}

export function runNxtProbePolaritySelfTest(): void {
  const pack = 'nxt-config/board/scylla1_0_h723/motor-24v/entry.g'
  const src = (role: NxtProbeRole, packEntry: unknown, sysFileNames: readonly string[] | null) =>
    JSON.stringify(probePolarityBootSource({ role, packEntry, sysFileNames }))
  const want = (got: string, exp: NxtProbePolarityBootSource, why: string) => {
    if (got !== JSON.stringify(exp)) {
      throw new Error(`probePolarityBootSource: ${why} (got ${got})`)
    }
  }

  // Board pack loaded, no override file: the setting holds.
  want(src('toolsetter', pack, ['config.g', 'nxt-user-vars.g']), { kind: 'setting' }, 'pack + no file → setting')
  want(src('touch', pack, []), { kind: 'setting' }, 'pack + empty 0:/sys → setting')

  // Override file: per probe, any case.
  want(
    src('toolsetter', pack, ['config.g', 'toolsetter.g']),
    { kind: 'file', path: '0:/sys/toolsetter.g' },
    'toolsetter.g overrides the toolsetter'
  )
  want(
    src('touch', pack, ['TouchProbe.G']),
    { kind: 'file', path: '0:/sys/touchprobe.g' },
    'touchprobe.g matches in any case'
  )
  want(src('touch', pack, ['toolsetter.g']), { kind: 'setting' }, "toolsetter.g doesn't affect the touch probe")
  want(src('toolsetter', pack, ['touchprobe.g']), { kind: 'setting' }, "touchprobe.g doesn't affect the toolsetter")
  want(src('toolsetter', pack, ['toolsetter.g.bak', 'my-toolsetter.g']), { kind: 'setting' }, 'only the exact name counts')

  // No pack: the machine config, whatever is in 0:/sys.
  for (const none of [undefined, null, '', '  ', 0]) {
    want(src('toolsetter', none, ['toolsetter.g']), { kind: 'machineConfig' }, `pack entry ${JSON.stringify(none)} → machineConfig`)
  }
  want(
    src('toolsetter', 'nxt-user-board.g', ['toolsetter.g']),
    { kind: 'file', path: '0:/sys/toolsetter.g' },
    'nxt-user-board.g runs a pack entry.g, so it counts as the pack'
  )

  // Listing failed: don't guess.
  want(src('toolsetter', pack, null), { kind: 'unknown' }, 'no listing → unknown')
}
