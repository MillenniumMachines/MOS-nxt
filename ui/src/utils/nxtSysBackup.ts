/**
 * Backups of 0:/sys/ files that nxt replaces (#172).
 *
 * Apply platform sys files, the prompt after a platform change, and Custom Save
 * write home*.g (and board.txt) to 0:/sys/. With pack loading Off the machine's
 * own config sets up the board, so those files are the machine's own. Before
 * replacing a file whose content changes, nxt copies it to a timestamped folder.
 *
 * Pure helpers (no DWC store), so dist/check-sys-deploy-backup.mjs can run the
 * self-test under Node. The writes are in nxtBoardSysDeploy.ts.
 */

export const NXT_SYS_DIR = '0:/sys'
export const NXT_SYS_BACKUP_ROOT = '0:/sys/nxt-backup'

const pad = (n: number, width = 2): string => String(n).padStart(width, '0')

/** Backup folder for one deploy, e.g. 0:/sys/nxt-backup/2026-12-20_153012 (local time). */
export function sysBackupDir(now: Date): string {
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `${NXT_SYS_BACKUP_ROOT}/${day}_${time}`
}

/** The file name of a file directly in 0:/sys/, or null for any other path. */
export function sysFileName(dest: string): string | null {
  const prefix = `${NXT_SYS_DIR}/`
  if (!dest.startsWith(prefix)) {
    return null
  }
  const name = dest.slice(prefix.length)
  return name !== '' && !name.includes('/') ? name : null
}

/** Same content apart from line endings and trailing newlines (uploadDwcFile adds one). */
export function sameFileContent(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  return norm(a) === norm(b)
}

export type SysFileWrite = { dest: string; content: string }
export type SysBackup = { dest: string; backup: string }

/**
 * The files about to be written that replace a file with different content.
 * @param current content of each dest that exists now (missing = no file)
 * @throws when a dest isn't directly in 0:/sys/
 */
export function planSysBackups(
  files: SysFileWrite[],
  current: Record<string, string | undefined>,
  backupDir: string
): SysBackup[] {
  const plan: SysBackup[] = []
  for (const f of files) {
    const name = sysFileName(f.dest)
    if (name == null) {
      throw new Error(`Not a file in ${NXT_SYS_DIR}/: ${f.dest}`)
    }
    const now = current[f.dest]
    if (now != null && !sameFileContent(now, f.content)) {
      plan.push({ dest: f.dest, backup: `${backupDir}/${name}` })
    }
  }
  return plan
}

/** Reads and writes for writeWithBackups (the DWC ones are in nxtBoardSysDeploy.ts). */
export type SysFileIo = {
  /** The file's content, or null when there is no such file. Throws on any other failure. */
  read(path: string): Promise<string | null>
  write(path: string, content: string): Promise<void>
}

export type SysWriteResult = {
  /** Paths written */
  written: string[]
  /** Copies of the files they replaced (only those whose content changed) */
  backups: string[]
}

/**
 * Write files directly in 0:/sys/, first copying each one that exists with
 * different content to backupDir. Every file is read and every backup written
 * before any new file, so a failed read or backup leaves the old files in place.
 * Each file is read on its own: a listing of 0:/sys/ needs most of RRF's reply
 * buffers on a standalone board and can fail with 503 while DWC is busy.
 */
export async function writeWithBackups(files: SysFileWrite[], backupDir: string, io: SysFileIo): Promise<SysWriteResult> {
  for (const f of files) {
    if (sysFileName(f.dest) == null) {
      throw new Error(`Not a file in ${NXT_SYS_DIR}/: ${f.dest}`)
    }
  }
  const current: Record<string, string> = {}
  for (const f of files) {
    let now: string | null
    try {
      now = await io.read(f.dest)
    } catch (e) {
      const why = e instanceof Error && e.message ? ` (${e.message})` : ''
      throw new Error(`Could not read ${f.dest} to back it up${why}; nothing was written`)
    }
    if (now != null) {
      current[f.dest] = now
    }
  }
  const plan = planSysBackups(files, current, backupDir)
  for (const b of plan) {
    await io.write(b.backup, current[b.dest])
  }
  for (const f of files) {
    await io.write(f.dest, f.content)
  }
  return { written: files.map((f) => f.dest), backups: plan.map((b) => b.backup) }
}

/**
 * Confirm text for replacing 0:/sys/ files: with pack loading Off, the warning
 * comes first, because the files are probably the machine's own.
 */
export function composeSysDeployConfirm(confirm: string, packLoadOffWarning: string, bootstrapMode: unknown): string {
  return bootstrapMode === 'auto' ? confirm : `${packLoadOffWarning}\n\n${confirm}`
}

export function runNxtSysBackupSelfTest(): void {
  const eq = (got: unknown, want: unknown, what: string) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      throw new Error(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)
    }
  }

  eq(sysBackupDir(new Date(2026, 11, 20, 15, 30, 12)), '0:/sys/nxt-backup/2026-12-20_153012', 'sysBackupDir')
  eq(sysBackupDir(new Date(2027, 0, 5, 7, 8, 9)), '0:/sys/nxt-backup/2027-01-05_070809', 'sysBackupDir pads')

  eq(sysFileName('0:/sys/homex.g'), 'homex.g', 'sysFileName')
  eq(sysFileName('0:/sys/nxt-user-custom/limits.g'), null, 'sysFileName subfolder')
  eq(sysFileName('0:/macros/homex.g'), null, 'sysFileName other folder')
  eq(sysFileName('0:/sys/'), null, 'sysFileName folder')

  eq(sameFileContent('G28\r\nM400\n', 'G28\nM400'), true, 'sameFileContent line endings')
  eq(sameFileContent('G28\n\n', 'G28'), true, 'sameFileContent trailing newlines')
  eq(sameFileContent('G28 X', 'G28 Y'), false, 'sameFileContent differs')
  eq(sameFileContent(' G28', 'G28'), false, 'sameFileContent leading space counts')

  const dir = '0:/sys/nxt-backup/2026-12-20_153012'
  const files = [
    { dest: '0:/sys/homex.g', content: 'new x\n' },
    { dest: '0:/sys/homey.g', content: 'same y\n' },
    { dest: '0:/sys/homez.g', content: 'new z\n' },
    { dest: '0:/sys/board.txt', content: 'pins\n' }
  ]
  const current = { '0:/sys/homex.g': 'old x', '0:/sys/homey.g': 'same y', '0:/sys/board.txt': 'my pins' }
  eq(
    planSysBackups(files, current, dir),
    [
      { dest: '0:/sys/homex.g', backup: `${dir}/homex.g` },
      { dest: '0:/sys/board.txt', backup: `${dir}/board.txt` }
    ],
    'planSysBackups: changed files only, none for a new or unchanged file'
  )
  eq(planSysBackups(files, { '0:/sys/homez.g': '' }, dir), [{ dest: '0:/sys/homez.g', backup: `${dir}/homez.g` }], 'planSysBackups: an empty file is backed up')
  let threw = false
  try {
    planSysBackups([{ dest: '0:/sys/nxt-user-custom/limits.g', content: '' }], {}, dir)
  } catch {
    threw = true
  }
  eq(threw, true, 'planSysBackups throws for a file outside 0:/sys/')

  eq(composeSysDeployConfirm('Replace?', 'Pack loading is Off.', 'auto'), 'Replace?', 'confirm with pack loading Auto')
  for (const mode of ['off', null, undefined, '']) {
    eq(composeSysDeployConfirm('Replace?', 'Pack loading is Off.', mode), 'Pack loading is Off.\n\nReplace?', `confirm with mode ${String(mode)}`)
  }
}

/** writeWithBackups against an in-memory SD card that logs every read and write. */
export async function runNxtSysBackupWriteSelfTest(): Promise<void> {
  const eq = (got: unknown, want: unknown, what: string) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      throw new Error(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)
    }
  }
  const fakeSd = (files: Record<string, string>, opts: { failRead?: string; failWrite?: string } = {}) => {
    const sd = new Map(Object.entries(files))
    const log: string[] = []
    const io: SysFileIo = {
      async read(p) {
        log.push(`read ${p}`)
        if (p === opts.failRead) throw new Error('Operation failed: Service Unavailable')
        return sd.has(p) ? (sd.get(p) as string) : null
      },
      async write(p, c) {
        log.push(`write ${p}`)
        if (p === opts.failWrite) throw new Error('upload failed')
        sd.set(p, c)
      }
    }
    return { sd, log, io }
  }
  const dir = '0:/sys/nxt-backup/2026-12-20_153012'
  const files = [
    { dest: '0:/sys/homex.g', content: 'new x\n' },
    { dest: '0:/sys/homey.g', content: 'same y\n' },
    { dest: '0:/sys/homez.g', content: 'new z\n' },
    { dest: '0:/sys/board.txt', content: 'pack pins\n' }
  ]
  const mine = { '0:/sys/homex.g': 'my x', '0:/sys/homey.g': 'same y', '0:/sys/board.txt': '' }

  // Changed files are copied first; a missing or unchanged one is not; an empty one is.
  {
    const { sd, log, io } = fakeSd(mine)
    const r = await writeWithBackups(files, dir, io)
    eq(r, {
      written: files.map((f) => f.dest),
      backups: [`${dir}/homex.g`, `${dir}/board.txt`]
    }, 'writeWithBackups result')
    eq(log, [
      ...files.map((f) => `read ${f.dest}`),
      `write ${dir}/homex.g`, `write ${dir}/board.txt`,
      ...files.map((f) => `write ${f.dest}`)
    ], 'writeWithBackups: read all, then the backups, then the new files')
    eq([sd.get(`${dir}/homex.g`), sd.get(`${dir}/board.txt`), sd.get('0:/sys/homez.g')], ['my x', '', 'new z\n'], 'writeWithBackups contents')
  }

  // A read that fails (not a missing file) stops everything before the first write.
  {
    const { log, io } = fakeSd(mine, { failRead: '0:/sys/board.txt' })
    let msg = ''
    try {
      await writeWithBackups(files, dir, io)
    } catch (e) {
      msg = e instanceof Error ? e.message : String(e)
    }
    eq(/0:\/sys\/board\.txt/.test(msg) && /nothing was written/.test(msg) && /Service Unavailable/.test(msg), true, `failed read message (${msg})`)
    eq(log.filter((l) => l.startsWith('write')), [], 'failed read writes nothing')
  }

  // A backup that can't be written leaves every old file in place.
  {
    const { log, io } = fakeSd(mine, { failWrite: `${dir}/board.txt` })
    let threw = false
    try {
      await writeWithBackups(files, dir, io)
    } catch {
      threw = true
    }
    eq(threw, true, 'failed backup throws')
    eq(log.filter((l) => l.startsWith('write 0:/sys/home') || l === 'write 0:/sys/board.txt'), [], 'failed backup writes no new file')
  }

  // A file outside 0:/sys/ is refused before anything is read.
  {
    const { log, io } = fakeSd(mine)
    let threw = false
    try {
      await writeWithBackups([files[0], { dest: '0:/sys/nxt-user-custom/limits.g', content: '' }], dir, io)
    } catch {
      threw = true
    }
    eq([threw, log], [true, []], 'file outside 0:/sys/ is refused before any read')
  }
}
