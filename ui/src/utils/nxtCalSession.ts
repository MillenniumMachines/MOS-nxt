/**
 * Calibration panel session in DWC plugin settings (not firmware globals): it survives leaving the
 * panel and reloading DWC. The data and its rules are in nxtCalSessionModel.ts.
 */
import { PluginDataType, setPluginData } from '../compat/dwcStore'
import {
  cloneNxtCalSession,
  emptyNxtCalSession,
  normalizeNxtCalSession,
  type NxtCalSession
} from './nxtCalSessionModel'

export * from './nxtCalSessionModel'

export const NXT_CAL_SESSION_KEY = 'nxtCalSession'
export const NXT_CAL_SESSION_PLUGIN = 'nxt'

/** The stored session (a version 1 one migrated), or null. */
export function readNxtCalSession(plugins: unknown): NxtCalSession | null {
  const raw =
    plugins != null && typeof plugins === 'object'
      ? (plugins as Record<string, Record<string, unknown>>)?.[NXT_CAL_SESSION_PLUGIN]?.[NXT_CAL_SESSION_KEY]
      : undefined
  return normalizeNxtCalSession(raw)
}

export function writeNxtCalSession(session: NxtCalSession): void {
  setPluginData(
    NXT_CAL_SESSION_PLUGIN,
    PluginDataType.globalSetting,
    NXT_CAL_SESSION_KEY,
    cloneNxtCalSession(session)
  )
}

export function defaultNxtCalSessionPluginData(): NxtCalSession {
  return emptyNxtCalSession()
}
