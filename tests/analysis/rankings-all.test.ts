import { describe, expect, it } from 'vitest'
import { chunk, parseOpts } from '../../scripts/analysis/rankings-all'

describe('rankings:full', () => {
  it('divide le mappe in blocchi contigui e completi', () => {
    const maps = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    const b = chunk(maps, 3)
    expect(b).toHaveLength(3)
    expect(b.flat()).toEqual(maps)
    expect(Math.max(...b.map(x => x.length)) - Math.min(...b.map(x => x.length))).toBeLessThanOrEqual(1)
    expect(chunk(['a'], 5)).toEqual([['a']])
  })
  it('legge le opzioni', () => {
    const o = parseOpts(['x.json', '--procs', '3', '--work', 'w', '--chunks', '2', '--detach'])
    expect(o).toEqual({ extra: 'x.json', procs: 3, work: 'w', chunks: 2, detach: true })
    expect(parseOpts([]).procs).toBeGreaterThanOrEqual(1)
    expect(() => parseOpts(['--procs', '0'])).toThrow()
    expect(() => parseOpts(['--boh'])).toThrow()
  })
})
