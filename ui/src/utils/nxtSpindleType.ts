/**
 * VFD run-input wiring for the RRF spindle (#29): M950 R<n> T<type>.
 * 0 = enable + direction (RRF default, `enaDir`), 1 = forward + reverse (`fwdRev`).
 * With 0 on a VFD wired with separate FOR / REV run inputs, M4 turns both inputs on
 * and the VFD shows REV but doesn't run, with no error.
 *
 * Configuration keeps the choice in global.nxtSpindleType (null = leave the machine's
 * spindle config alone); nxt-spindle-type-apply.g sends it at boot and when it changes.
 */

export type NxtSpindleType = 0 | 1

export const NXT_SPINDLE_TYPE_ITEMS: ReadonlyArray<{ value: NxtSpindleType; title: string }> = [
  { value: 0, title: 'Enable + Direction (EN / DIR)' },
  { value: 1, title: 'Forward + Reverse (FOR / REV)' }
]

/** 0 or 1; anything else (unset, out of range, wrong type) is null. */
export function normalizeSpindleType(value: unknown): NxtSpindleType | null {
  return value === 0 || value === 1 ? value : null
}

/** RRF spindles[n].type → 0 / 1. */
export function spindleTypeFromOm(type: unknown): NxtSpindleType | null {
  if (type === 'enaDir') return 0
  if (type === 'fwdRev') return 1
  return null
}

/** What Configuration shows: the saved choice, else the type the machine runs now. */
export function spindleTypeShown(
  saved: unknown,
  spindle: { type?: unknown } | null | undefined
): NxtSpindleType | null {
  return normalizeSpindleType(saved) ?? spindleTypeFromOm(spindle?.type)
}

/**
 * Only for a stopped spindle that has a direction / reverse pin: RRF 3.7.0 marks the spindle
 * stopped on M950 without switching its outputs, and without a third pin T changes nothing.
 */
export function spindleTypeChangeAllowed(
  spindle: { state?: unknown; canReverse?: unknown } | null | undefined
): boolean {
  return spindle?.state === 'stopped' && spindle?.canReverse === true
}

/**
 * Configuration shows the select only for a spindle with a direction / reverse pin, and not
 * when ArborCTL is live: it runs the VFD over RS-485, so the run inputs aren't used.
 */
export function spindleTypeSelectShown(
  spindle: { canReverse?: unknown } | null | undefined,
  arborCtlLive: boolean
): boolean {
  return spindle?.canReverse === true && !arborCtlLive
}

export function runNxtSpindleTypeSelfTest(): void {
  if (normalizeSpindleType(0) !== 0 || normalizeSpindleType(1) !== 1) {
    throw new Error('normalizeSpindleType must keep 0 and 1')
  }
  for (const bad of [null, undefined, 2, -1, 0.5, '1', Number.NaN, true]) {
    if (normalizeSpindleType(bad) !== null) {
      throw new Error(`normalizeSpindleType(${String(bad)}) must be null`)
    }
  }

  if (spindleTypeFromOm('enaDir') !== 0 || spindleTypeFromOm('fwdRev') !== 1) {
    throw new Error('spindleTypeFromOm must map enaDir → 0 and fwdRev → 1')
  }
  if (spindleTypeFromOm(undefined) !== null || spindleTypeFromOm('other') !== null) {
    throw new Error('spindleTypeFromOm must be null for an unknown or missing type')
  }

  // Shown value: the saved choice, else what the machine runs now.
  if (spindleTypeShown(1, { type: 'enaDir' }) !== 1) {
    throw new Error('spindleTypeShown: a saved choice wins over the live type')
  }
  if (spindleTypeShown(null, { type: 'fwdRev' }) !== 1) {
    throw new Error('spindleTypeShown: with nothing saved, show the live type')
  }
  if (spindleTypeShown(null, null) !== null) {
    throw new Error('spindleTypeShown: nothing saved and no spindle → null')
  }

  // RRF marks the spindle stopped on M950 without switching its outputs: stopped only.
  if (!spindleTypeChangeAllowed({ state: 'stopped', canReverse: true })) {
    throw new Error('spindleTypeChangeAllowed: a stopped spindle with a direction pin can change')
  }
  for (const s of [
    { state: 'forward', canReverse: true },
    { state: 'reverse', canReverse: true },
    { state: 'unconfigured', canReverse: true },
    { state: 'stopped', canReverse: false },
    null,
    undefined
  ]) {
    if (spindleTypeChangeAllowed(s)) {
      throw new Error(`spindleTypeChangeAllowed must refuse ${JSON.stringify(s)}`)
    }
  }

  // Shown only with a direction / reverse pin, and not when ArborCTL drives the VFD over RS-485.
  if (!spindleTypeSelectShown({ canReverse: true }, false)) {
    throw new Error('spindleTypeSelectShown: a spindle with a direction pin shows the select')
  }
  for (const [s, arbor] of [
    [{ canReverse: true }, true],
    [{ canReverse: false }, false],
    [{}, false],
    [null, false],
    [undefined, false]
  ] as const) {
    if (spindleTypeSelectShown(s, arbor)) {
      throw new Error(`spindleTypeSelectShown must hide for ${JSON.stringify(s)}, ArborCTL ${arbor}`)
    }
  }

  if (
    JSON.stringify(NXT_SPINDLE_TYPE_ITEMS.map((i) => i.value)) !== '[0,1]' ||
    !NXT_SPINDLE_TYPE_ITEMS.every((i) => i.title.length > 0)
  ) {
    throw new Error('NXT_SPINDLE_TYPE_ITEMS must offer 0 and 1 with titles')
  }
}
