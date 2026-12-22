/**
 * Shared persist path for Configuration Save, Calibration Save, and Custom Apply.
 * Keeps nxt-user-vars.g, bootstrap/custom sentinels, and Custom pack deploy consistent.
 */
import type { NxtUserConfigDraft } from './nxtUserVarsPersistence'
import {
  buildNxtUserVarsGcode,
  snapshotConfigFromOm,
  applyDatumVirtualFromSetter,
  formatPersistedNumber,
  formatPersistedVector,
  emptyConfigDraft,
  probeGeometryChanged,
  setterDatumZ
} from './nxtUserVarsPersistence'
import { buildCustomPackFiles, customAAxisPartiallyConfigured } from './nxtCustomPackGenerate'
import { deployPlatformSysFiles } from './nxtBoardSysDeploy'
import { sysBackupDir } from './nxtSysBackup'
import { syncBoardBootstrapSentinels } from './nxtBoardBootstrapSync'
import {
  NXT_CUSTOM_A_REQUESTED_PATH,
  NXT_CUSTOM_REQUESTED_PATH,
  NXT_USER_VARS_DWC_PATH,
  deleteDwcFile,
  dwcFileExists,
  uploadDwcFile
} from './nxtFileUpload'
import { ensureSetFirmwareGlobal, clearFirmwareGlobalIfExists } from './nxtOmEnsureSet'
import store from '../compat/dwcStore'

let _customGlobalsEnsured = false
let _customGlobalsConnGen = -1

function connectionGeneration(): number {
  try {
    return store.getters?.isConnected ? 1 : 0
  } catch {
    return 0
  }
}

/** Reset in-session Custom globals cache (tests / soft reload). */
export function resetCustomGlobalsEnsureCache(): void {
  _customGlobalsEnsured = false
  _customGlobalsConnGen = -1
}

export function splitCustomPackFiles(packFiles: Record<string, string>): {
  generatedHomes: Record<string, string>
  overlays: Record<string, string>
} {
  const homeNames = new Set(['homex.g', 'homey.g', 'homez.g', 'homeall.g', 'homea.g'])
  const generatedHomes: Record<string, string> = {}
  const overlays: Record<string, string> = {}
  for (const [name, body] of Object.entries(packFiles)) {
    if (homeNames.has(name)) {
      generatedHomes[name] = body
    } else {
      overlays[name] = body
    }
  }
  return { generatedHomes, overlays }
}

/**
 * Ensure Custom-platform globals exist (same path as nxt.g: nxt-custom-globals.g).
 * Cached until disconnect/reload so keystroke edits do not re-M98 every time.
 */
export async function ensureCustomGlobals(
  sendCode: (code: string) => Promise<unknown>
): Promise<void> {
  const gen = connectionGeneration()
  if (gen === 0) {
    _customGlobalsEnsured = false
    _customGlobalsConnGen = 0
    return
  }
  if (_customGlobalsEnsured && _customGlobalsConnGen === gen) {
    return
  }
  try {
    await sendCode('M98 P"nxt-custom-globals.g"')
    _customGlobalsEnsured = true
    _customGlobalsConnGen = gen
  } catch (e) {
    console.warn('nxt: ensureCustomGlobals', e)
  }
}

/** Idempotent Custom sentinel: upload only when needed; delete only when present. */
export async function syncCustomRequestedSentinel(wantCustom: boolean): Promise<void> {
  const exists = await dwcFileExists(NXT_CUSTOM_REQUESTED_PATH)
  if (wantCustom) {
    if (!exists) {
      await uploadDwcFile(
        NXT_CUSTOM_REQUESTED_PATH,
        '; Platform=Custom — declare nxtCustom* before user-vars\n'
      )
    }
    return
  }
  if (exists) {
    try {
      await deleteDwcFile(NXT_CUSTOM_REQUESTED_PATH)
    } catch {
      /* absent is fine */
    }
  }
}

/** Optional A-axis Custom keys — OM budget; pairs with nxt-custom-globals.g gate. */
export async function syncCustomARequestedSentinel(wantA: boolean): Promise<void> {
  const exists = await dwcFileExists(NXT_CUSTOM_A_REQUESTED_PATH)
  if (wantA) {
    if (!exists) {
      await uploadDwcFile(
        NXT_CUSTOM_A_REQUESTED_PATH,
        '; Custom A-axis fields set — declare nxtCustomA* in nxt-custom-globals.g\n'
      )
    }
    return
  }
  if (exists) {
    try {
      await deleteDwcFile(NXT_CUSTOM_A_REQUESTED_PATH)
    } catch {
      /* absent is fine */
    }
  }
}

export type PersistNxtUserConfigOpts = {
  /** Upload nxt-user-vars.g (default true). */
  uploadUserVars?: boolean
  /** Sync bootstrap .requested / .skip from draft.nxtBoardBootstrapMode (default true when connected). */
  syncBootstrap?: boolean
  /** Sync nxt-custom.requested from platform (default true when connected). */
  syncCustomRequested?: boolean
  /** M98 nxt-custom-globals.g once when Custom (default true when connected + custom). */
  ensureCustomGlobals?: boolean
  /** Deploy Custom pack homes + overlays (default true when custom). */
  deployCustomPack?: boolean
  /** Folder for copies of the 0:/sys/ files the Custom deploy replaces (default: a new sysBackupDir). */
  sysBackupDir?: string
  /** Also write this board pack's board.txt in the Custom deploy's pass (Apply). */
  boardShortName?: string | null
  /** Set nxtBoardSysDeployPlatform after custom deploy (default true). */
  setBoardSysDeployPlatform?: boolean
  /** Live OM updates — required for ensureCustomGlobals / setBoardSysDeployPlatform. */
  sendCode?: (code: string) => Promise<unknown>
  /** Treat as connected (default: store getter). */
  isConnected?: boolean
}

export type PersistNxtUserConfigResult = {
  userVarsPath: string
  bootMode: 'auto' | 'off'
  customDeployed: string[]
  /** Copies of the 0:/sys/ files the Custom deploy replaced (content changed) */
  customBackups: string[]
}

function isCustomDraft(draft: NxtUserConfigDraft): boolean {
  return draft.nxtPlatformProfile === 'custom'
}

/**
 * Persist operator config draft to SD (+ optional Custom pack / sentinels).
 */
export async function persistNxtUserConfig(
  draft: NxtUserConfigDraft,
  opts: PersistNxtUserConfigOpts = {}
): Promise<PersistNxtUserConfigResult> {
  const connected =
    opts.isConnected ??
    (() => {
      try {
        return !!store.getters?.isConnected
      } catch {
        return false
      }
    })()

  const uploadUserVars = opts.uploadUserVars !== false
  const syncBootstrap = opts.syncBootstrap !== false && connected
  const syncCustom = opts.syncCustomRequested !== false && connected
  const doEnsure = opts.ensureCustomGlobals !== false && connected
  const deployCustom = opts.deployCustomPack !== false && isCustomDraft(draft)
  const setDeployPlat = opts.setBoardSysDeployPlatform !== false

  const bootMode = draft.nxtBoardBootstrapMode === 'auto' ? 'auto' : 'off'
  const custom = isCustomDraft(draft)

  let live: NxtUserConfigDraft = emptyConfigDraft()
  try {
    live = snapshotConfigFromOm(store.state?.machine?.model?.global)
  } catch {
    live = emptyConfigDraft()
  }

  if (probeGeometryChanged(live, draft)) {
    const z = setterDatumZ(draft.nxtToolSetterPos)
    if (z != null) {
      draft.nxtProbeVirtualTsZ = z
    }
  } else {
    applyDatumVirtualFromSetter(draft)
  }

  if (uploadUserVars) {
    const content = buildNxtUserVarsGcode(draft)
    await uploadDwcFile(NXT_USER_VARS_DWC_PATH, content)
  }

  if (opts.sendCode && connected) {
    try {
      if (probeGeometryChanged(live, draft)) {
        // nxt-probe-virtual-sync.g writes the live datum to nxt-probe-virtual.g, which nxt.g
        // loads after nxt-user-vars.g, so the live values must be the saved ones first.
        // (Formatted as nxt-user-vars.g is, so both files hold the same values.)
        await ensureSetFirmwareGlobal('nxtDeltaMachine', formatPersistedNumber(draft.nxtDeltaMachine), opts.sendCode)
        await ensureSetFirmwareGlobal('nxtToolSetterPos', formatPersistedVector(draft.nxtToolSetterPos), opts.sendCode)
        await ensureSetFirmwareGlobal('nxtTouchProbeRefPos', formatPersistedVector(draft.nxtTouchProbeRefPos), opts.sendCode)
        const z = setterDatumZ(draft.nxtToolSetterPos)
        if (z != null) {
          await ensureSetFirmwareGlobal('nxtProbeVirtualTsZ', String(z), opts.sendCode)
        }
        await opts.sendCode('M98 P"nxt-probe-virtual-sync.g"')
      }
    } catch (e) {
      console.warn('nxt: probe virtual rewrite after geometry Save', e)
    }
    // Null deprecated / stray OM keys if still present (RRF cannot delete keys).
    for (const dep of [
      'nxtBoardKitKey',
      'nxtScyllaMotorVoltage',
      'nxtBoardPackExpectedEntry',
      'nxtRgbLedIndex',
      'nxtCalDefZ'
    ] as const) {
      try {
        await clearFirmwareGlobalIfExists(dep, opts.sendCode)
      } catch (e) {
        console.warn(`nxt: clear deprecated ${dep}`, e)
      }
    }
  }

  if (syncBootstrap) {
    await syncBoardBootstrapSentinels(bootMode)
  }

  if (syncCustom) {
    await syncCustomRequestedSentinel(custom)
    await syncCustomARequestedSentinel(custom && customAAxisPartiallyConfigured(draft))
  }

  if (doEnsure && custom && opts.sendCode) {
    await ensureCustomGlobals(opts.sendCode)
  }

  let customDeployed: string[] = []
  let customBackups: string[] = []
  if (deployCustom) {
    const packFiles = buildCustomPackFiles(draft)
    const { generatedHomes, overlays } = splitCustomPackFiles(packFiles)
    const deployed = await deployPlatformSysFiles('custom', {
      backupDir: opts.sysBackupDir ?? sysBackupDir(new Date()),
      boardShortName: opts.boardShortName,
      generatedContents: generatedHomes,
      packOverlayContents: overlays
    })
    customDeployed = deployed.written
    customBackups = deployed.backups
    if (setDeployPlat && opts.sendCode && connected) {
      draft.nxtBoardSysDeployPlatform = 'custom'
      await ensureSetFirmwareGlobal('nxtBoardSysDeployPlatform', '"custom"', opts.sendCode)
    }
  }

  return {
    userVarsPath: NXT_USER_VARS_DWC_PATH,
    bootMode,
    customDeployed,
    customBackups
  }
}
