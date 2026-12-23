/**
 * Ask RRF for folder lists in small pages (#189).
 *
 * rr_filelist without `max` fills all the free output buffers. RRF checks that 2 × the name's
 * length + 50 bytes are left before it writes an entry, but an entry takes about 66 + the
 * length, so when a page ends on a file with a short name (G27.g, M7.g) it runs out, drops the
 * page and answers 503. Whether that happens depends on the folder's order and the number of
 * free buffers, so it keeps happening until one of them changes: DWC's retries fail too.
 *
 * 0:/sys has around 180 files with nxt, more than one full page. With `max`, a page ends long
 * before the buffers do. Firmware that doesn't know `max` ignores it.
 */

/** Files per page: about 3.5 KB of the 10 KB of output buffers on an STM32H7 or Duet 3 board. */
export const NXT_FILE_LIST_PAGE = 40

/** The parameters for a connector request: rr_filelist gets a page limit, the rest are unchanged. */
export function withFileListPage<T>(path: string, params: T): T {
  if (path !== 'rr_filelist' || params === null || typeof params !== 'object' || 'max' in params) {
    return params
  }
  return { ...params, max: NXT_FILE_LIST_PAGE }
}

/**
 * RRF 3.7.1's page loop (RepRap::GetFilelistResponse): the index of the next page (0 for none),
 * or null when the reply overflows and RRF answers 503. `freeBuffers` are the 256-byte output
 * buffers free once the reply has its first one; RRF keeps 4 back.
 */
export function rrfFileListPage(names: string[], first: number, freeBuffers: number, max = -1): number | null {
  const entry = (n: string) => `{"type":"f","name":"${n}","size":1234,"date":"2026-01-01T00:00:00"}`.length
  let left = 256 - `{"dir":"0:/sys","first":${first},"files":[`.length + (freeBuffers - 4) * 256
  let next = 0
  for (let i = first; i < names.length; i++) {
    if (left < names[i].length * 2 + 50 || (max > 0 && i >= first + max)) {
      next = i
      break
    }
    left -= entry(names[i]) + (i === first ? 0 : 1)
  }
  return left - `],"next":${next}}\n`.length < 0 ? null : next
}

/** Self-test, run by dist/check-file-list-pages.mjs with the names of nxt's sys files. Throws on the first failure. */
export function runNxtFileListPageSelfTest(sysFiles: string[]): void {
  const fail = (m: string) => {
    throw new Error(m)
  }
  const p = { dir: '0:/sys', first: 0 }
  const q = withFileListPage('rr_filelist', p) as Record<string, unknown>
  if (q.max !== NXT_FILE_LIST_PAGE || q.dir !== '0:/sys' || q.first !== 0) fail('rr_filelist should keep dir and first and get max')
  if ('max' in p) fail("the caller's parameters shouldn't change")
  if ((withFileListPage('rr_filelist', { ...p, max: 5 }) as Record<string, unknown>).max !== 5) fail('a max that is there should stay')
  if (withFileListPage('rr_download', p) !== p) fail('other requests should be unchanged')
  if (withFileListPage('rr_filelist', null) !== null) fail('no parameters should stay no parameters')

  // The bug: with some numbers of free buffers, a full page of nxt's own files overflows.
  let refused = 0
  for (let free = 20; free <= 38; free++) {
    if (rrfFileListPage(sysFiles, 0, free) === null) refused++
    // The fix: every page fits, down to half the buffers free, and the pages cover every file.
    let first = 0
    let pages = 0
    do {
      const next = rrfFileListPage(sysFiles, first, free, NXT_FILE_LIST_PAGE)
      if (next === null) fail(`page from ${first} overflows with ${free} buffers free`)
      if (next !== 0 && next !== first + NXT_FILE_LIST_PAGE) fail(`page from ${first} ends at ${next} with ${free} buffers free`)
      first = next as number
      pages++
    } while (first !== 0)
    if (pages !== Math.ceil(sysFiles.length / NXT_FILE_LIST_PAGE)) fail(`${pages} pages for ${sysFiles.length} files`)
  }
  if (refused === 0) fail("the model doesn't show the bug any more: check it against RRF")
}
