/**
 * What stops a Stock Preparation program being saved or run, where it's saved, and the settings
 * kept from last time.
 * Pure helpers for StockPreparationPanel.vue; tested in ui/scripts/stock-prep-gcode-tests.ts
 */

const JOB_FOLDER = '0:/gcodes/'

export interface StockPrepState {
  connected: boolean
  nxtReady: boolean
  /** Loaded tool, or null when there is none */
  tool: number | null
  probeTool: number | null
  spindleSpeed: number
  spindleMin: number | null
  spindleMax: number | null
  filename: string
  /** From validateGCodeParameters */
  errors: string[]
  /** RRF's state.status */
  status: string
  homed: boolean
}

/** Full path of the job file, or null when the name isn't allowed. */
export function stockPrepJobPath(filename: string): string | null {
  return /^[a-zA-Z0-9_-]+$/.test(filename) ? `${JOB_FOLDER}${filename}.gcode` : null
}

/** Why the program can't be saved yet, or null when it can. */
export function stockPrepSaveBlocker(s: StockPrepState): string | null {
  if (!s.connected) return 'Not connected to the machine.'
  if (!s.nxtReady) return "nxt isn't loaded on the machine."
  if (s.tool === null || s.tool < 0) return 'Load the facing tool first. The G-code is written for the loaded tool.'
  if (s.tool === s.probeTool) return 'The touch probe is loaded. Load the facing tool first.'
  if (s.errors.length > 0) return s.errors[0]
  if (s.spindleMin !== null && s.spindleSpeed < s.spindleMin) return `Spindle speed is below the spindle's minimum (${s.spindleMin} RPM).`
  if (s.spindleMax !== null && s.spindleSpeed > s.spindleMax) return `Spindle speed is above the spindle's maximum (${s.spindleMax} RPM).`
  if (stockPrepJobPath(s.filename) === null) return 'The filename can only have letters, numbers, dashes and underscores.'
  return null
}

/** Why the program can't be run yet, or null when it can. */
export function stockPrepRunBlocker(s: StockPrepState): string | null {
  const save = stockPrepSaveBlocker(s)
  if (save !== null) return save
  if (s.status !== 'idle') return 'The machine is busy.'
  if (!s.homed) return 'Home all axes first.'
  return null
}

/** Settings as they were left last time. Anything missing or of another type keeps its default. */
export function keptSettings<T extends Record<string, string | number | boolean>>(defaults: T, kept: unknown): T {
  const last = (kept ?? {}) as Record<string, unknown>
  const usable = Object.entries(defaults).map(([name, value]) => [name, typeof last[name] === typeof value ? last[name] : value])
  return Object.fromEntries(usable) as T
}
