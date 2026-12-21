/**
 * Deploy machine homing files to 0:/sys/ (from build-time manifest; deploy-only, not boot M98).
 * For custom platform, pass generatedContents to upload generated macros instead of SD templates.
 * Board packs may also ship board.txt → 0:/sys/board.txt, written in the same pass
 * (options.boardShortName). A file in 0:/sys/ whose content changes is first copied
 * to the caller's backup folder (sysBackupDir in nxtSysBackup.ts), see
 * writeSysFilesWithBackup (#172).
 */
import {
  nxtBoardPackFromManifest,
  nxtMachineFromManifest,
  nxtPlatformFromManifest
} from './nxtConfigManifestData'
import { downloadDwcTextFile, readDwcTextFileIfExists, uploadDwcFile } from './nxtFileUpload'
import { CUSTOM_PACK_SD_DIR } from './nxtCustomPackGenerate'
import { NXT_SYS_DIR, writeWithBackups, type SysFileWrite, type SysWriteResult } from './nxtSysBackup'

export type { SysWriteResult }

function machineSysDeploySourcePath(platformId: string, fileName: string): string {
  return `0:/sys/nxt-config/machine/${platformId}/${fileName}`
}

export function sysDeployFilesForPlatform(platformId: string): string[] {
  const m = nxtMachineFromManifest(platformId) ?? nxtPlatformFromManifest(platformId)
  return m?.sysDeployFiles ?? []
}

export const NXT_SYS_BOARD_TXT_DEST = '0:/sys/board.txt'

/**
 * Write files directly in 0:/sys/, copying each one that changes to backupDir
 * first (writeWithBackups). Each file is read on its own, never by listing
 * 0:/sys/: on a standalone board that reply can fail with 503 (#172).
 */
export async function writeSysFilesWithBackup(files: SysFileWrite[], backupDir: string): Promise<SysWriteResult> {
  return writeWithBackups(files, backupDir, {
    read: readDwcTextFileIfExists,
    write: async (path, content) => {
      await uploadDwcFile(path, content)
    }
  })
}

/**
 * The board pack's board.txt (RRF firmware pin table) as a write to 0:/sys/board.txt.
 * @returns null when no board is given or its pack has no board.txt
 */
export async function boardTxtSysFile(boardShortName: string | null | undefined): Promise<SysFileWrite | null> {
  if (boardShortName == null || String(boardShortName).trim() === '') {
    return null
  }
  const sn = String(boardShortName).trim()
  const pack = nxtBoardPackFromManifest(sn)
  const rel = pack?.boardTxtPath
  if (rel == null || rel === '') {
    return null
  }
  const sdPath = `0:/sys/${rel}`
  try {
    return { dest: NXT_SYS_BOARD_TXT_DEST, content: await downloadDwcTextFile(sdPath) }
  } catch {
    throw new Error(
      `Missing ${sdPath} on SD — reinstall the nxt plugin ZIP or copy macros/nxt-config/board/${sn}/board.txt`
    )
  }
}

export type DeployPlatformSysOptions = {
  /** Where files in 0:/sys/ whose content changes are copied first (sysBackupDir). */
  backupDir: string
  /** Also write this board pack's board.txt to 0:/sys/board.txt, in the same pass. */
  boardShortName?: string | null
  /** When set (custom Save/Apply), upload these bodies instead of downloading pack templates. */
  generatedContents?: Record<string, string>
  /** Also write generated pack overlays under 0:/sys/nxt-user-custom/ on SD. */
  packOverlayContents?: Record<string, string>
}

/**
 * Upload homing macros listed in machine/<id>/sys-deploy-manifest.txt, and the
 * board's board.txt when options.boardShortName is set.
 * Every template is read before anything is written.
 * @returns paths written (0:/sys/ files, then optional pack overlays) and backups made
 */
export async function deployPlatformSysFiles(
  platformId: string,
  options: DeployPlatformSysOptions
): Promise<SysWriteResult> {
  const machine = nxtMachineFromManifest(platformId) ?? nxtPlatformFromManifest(platformId)
  if (!machine?.hasCommonDeploy) {
    throw new Error(`Machine profile "${platformId}" has no sys deploy manifest`)
  }
  const sysFiles: SysFileWrite[] = []
  const deployedFromManifest = new Set<string>()
  for (const name of machine.sysDeployFiles) {
    let content: string
    if (options.generatedContents?.[name] != null) {
      content = options.generatedContents[name]
    } else {
      const sdPath = machineSysDeploySourcePath(platformId, name)
      try {
        content = await downloadDwcTextFile(sdPath)
      } catch {
        throw new Error(
          `Missing homing file ${sdPath} on SD — reinstall the nxt plugin ZIP or copy macros/nxt-config/machine/${platformId}/${name}`
        )
      }
    }
    sysFiles.push({ dest: `${NXT_SYS_DIR}/${name}`, content })
    deployedFromManifest.add(name)
  }

  // Extra generated homes (e.g. homea.g when A is configured) not listed in sys-deploy-manifest.
  if (options.generatedContents) {
    for (const [name, content] of Object.entries(options.generatedContents)) {
      if (deployedFromManifest.has(name)) continue
      sysFiles.push({ dest: `${NXT_SYS_DIR}/${name}`, content })
    }
  }

  const board = await boardTxtSysFile(options.boardShortName)
  if (board) {
    sysFiles.push(board)
  }

  // One pass for every 0:/sys/ file, so a failed read writes nothing at all.
  const result = await writeSysFilesWithBackup(sysFiles, options.backupDir)

  // nxt's own generated files (nxt-user-custom/), rebuilt from nxt-user-vars.g: no backup.
  const written = [...result.written]
  if (options.packOverlayContents) {
    for (const [name, content] of Object.entries(options.packOverlayContents)) {
      const dest = `${CUSTOM_PACK_SD_DIR}/${name}`
      await uploadDwcFile(dest, content)
      written.push(dest)
    }
  }
  return { written, backups: result.backups }
}
