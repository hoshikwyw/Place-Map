import { describe, expect, it } from 'vitest'
import { parseFlash } from '@/lib/flash-cookie'

describe('parseFlash', () => {
  it('reads what lib/flash.ts writes', () => {
    expect(parseFlash('{"type":"success","title":"Saved"}')).toEqual({ type: 'success', title: 'Saved', description: undefined })
    expect(parseFlash('{"type":"error","title":"No","description":"Why"}')).toEqual({ type: 'error', title: 'No', description: 'Why' })
  })

  it('ignores anything else rather than showing it', () => {
    for (const raw of ['', 'nope', '{}', '{"type":"loading","title":"x"}', '{"type":"info","title":""}', '{"type":"info","title":3}']) {
      expect(parseFlash(raw)).toBeNull()
    }
  })
})
