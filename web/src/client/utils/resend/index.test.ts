import { describe, expect, test } from 'bun:test'
import { askOnceMore, type Asked } from './index.ts'

type Line = { name: string; closed: boolean }

/** 1 request on `old`, which fails there; `next` is the tunnel after it. */
function setup({ method = 'GET', lost = true, left = false } = {}) {
  const old: Line = { name: 'old', closed: false }
  const next: Line = { name: 'next', closed: false }
  const sentOn: string[] = []
  const asked: Asked<Line, string> = {
    method,
    open: old,
    ask: async (open) => {
      sentOn.push(open.name)
      if (open !== old) return 'the file'
      old.closed = lost
      throw new Error('connection lost')
    },
    nextAfter: async () => next,
    hasLeft: () => left,
  }
  return { asked, sentOn, old, next }
}

describe('askOnceMore', () => {
  test('a request on a tunnel that is lost is sent again on the next one', async () => {
    const { asked, sentOn } = setup()
    expect(await askOnceMore(asked)).toBe('the file')
    expect(sentOn).toEqual(['old', 'next'])
  })

  test('an answer is not asked for twice', async () => {
    const { asked, sentOn, next } = setup()
    expect(await askOnceMore({ ...asked, open: next })).toBe('the file')
    expect(sentOn).toEqual(['next'])
  })

  test('a HEAD request is sent again, and one that can change something is not', async () => {
    const head = setup({ method: 'HEAD' })
    await askOnceMore(head.asked)
    expect(head.sentOn).toEqual(['old', 'next'])
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const { asked, sentOn } = setup({ method })
      await expect(askOnceMore(asked)).rejects.toThrow('connection lost')
      expect(sentOn).toEqual(['old'])
    }
  })

  test('a request that fails on an open tunnel is not sent again', async () => {
    const { asked, sentOn } = setup({ lost: false })
    await expect(askOnceMore(asked)).rejects.toThrow('connection lost')
    expect(sentOn).toEqual(['old'])
  })

  test('it is sent again 1 time only', async () => {
    const { asked, sentOn, next } = setup()
    const ask = async (open: Line) => {
      sentOn.push(open.name)
      open.closed = true
      throw new Error(`lost ${open.name}`)
    }
    await expect(askOnceMore({ ...asked, ask })).rejects.toThrow('lost next')
    expect(next.closed).toBe(true)
    expect(sentOn).toEqual(['old', 'next'])
  })

  test('nobody waits for the answer any more: not sent again, before or after the next tunnel', async () => {
    const gone = setup({ left: true })
    await expect(askOnceMore(gone.asked)).rejects.toThrow('connection lost')
    expect(gone.sentOn).toEqual(['old'])

    let left = false
    const { asked, sentOn, next } = setup()
    const nextAfter = async () => {
      left = true
      return next
    }
    await expect(askOnceMore({ ...asked, nextAfter, hasLeft: () => left })).rejects.toThrow('connection lost')
    expect(sentOn).toEqual(['old'])
  })
})
