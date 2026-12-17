import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'

const DEFAULT_TMP_ROOT = path.resolve(import.meta.dirname, '..', '..', 'tmp')

export const TEST_TMP_ROOT = process.env.DSH_MEMORY_TEST_TMP ?? DEFAULT_TMP_ROOT

/** Create a unique workspace directory under the workspace tmp folder. */
export function makeTempDir(prefix = 'dsh-memory-test-') {
  mkdirSync(TEST_TMP_ROOT, { recursive: true })
  return mkdtempSync(path.join(TEST_TMP_ROOT, prefix))
}

/** Remove a test directory tree. */
export function removeTempDir(dir) {
  rmSync(dir, { recursive: true, force: true })
}
