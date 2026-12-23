/**
 * Make DWC list folders in small pages on a standalone board, so 0:/sys opens in Files → Explorer (#189).
 * See nxtFileListPage.ts for why. Wraps the poll connector's request(), so DWC's own paging,
 * retries and errors stay as they are.
 */
import { useMachineStore } from '@/stores/machine'
import { withFileListPage } from './nxtFileListPage'

const PATCH_FLAG = '__nxtFileListPagePatched'

type Request = (method: string, path: string, params: unknown, ...rest: unknown[]) => Promise<unknown>

/**
 * Idempotent: safe if the plugin chunk evaluates more than once. DWC makes a new connector each
 * time it connects, so the connector is patched when a list is asked for.
 */
export function installNxtFileListPatch(): boolean {
  try {
    const store = useMachineStore() as ReturnType<typeof useMachineStore> & { [PATCH_FLAG]?: boolean }
    if (store[PATCH_FLAG]) {
      return true
    }
    const original = store.getFileList.bind(store)
    ;(store as { getFileList: typeof store.getFileList }).getFileList = ((directory: string) => {
      const connector = store.connector as unknown as { request: Request; [PATCH_FLAG]?: boolean } | null
      if (store.isStandaloneMode && connector !== null && !connector[PATCH_FLAG]) {
        const request = connector.request.bind(connector)
        connector.request = (method, path, params, ...rest) => request(method, path, withFileListPage(path, params), ...rest)
        connector[PATCH_FLAG] = true
      }
      return original(directory)
    }) as typeof store.getFileList
    store[PATCH_FLAG] = true
    return true
  } catch (err) {
    console.warn('[nxt] file list patch failed (0:/sys may not open in Files → Explorer):', err)
    return false
  }
}
