import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENGINE_FILES, engineHash } from '../../scripts/analysis/fingerprints'

describe('impronta del motore', () => {
  it('percorsi con «/» anche su Windows', () => {
    expect(ENGINE_FILES('.').every(f => !f.includes('\\'))).toBe(true)
  })
  it('stesso hash con fine riga CRLF (core.autocrlf)', () => {
    const root = mkdtempSync(join(tmpdir(), 'bb-hash-'))
    try {
      for (const f of ENGINE_FILES('.')) {
        cpSync(f, join(root, f))
        writeFileSync(join(root, f), readFileSync(join(root, f), 'utf8').replace(/\r?\n/g, '\r\n'))
      }
      expect(engineHash(root)).toBe(engineHash('.'))
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
})
