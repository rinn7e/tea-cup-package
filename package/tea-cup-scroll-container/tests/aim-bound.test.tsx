// @vitest-environment jsdom
/* MIT License

Copyright (c) 2026 Moremi Vannak

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE. */
// A scroll to a row at a stored offset (a restore, or an open at the stored
// reading position) lands the row's top that far above the view's top, held
// inside the row as the engine learns its size: a row drawn shorter than the
// offset keeps the view inside it, and a row that grows later (late images)
// is aimed at again, down to the stored pixel. jsdom has no layout: the rows'
// heights are given here, the engine's writes are read from `scrollTo`, and
// a row's later growth is reported by a stand-in `ResizeObserver`.
import { act } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as SC from '../src'
import { ScrollContainer } from '../src/component'

// The height of each row, by its index (`data-index`)
const heights = new Map<string, number>()
// Where the engine scrolled the list to, in order
const writes: number[] = []
// The stand-in observers, to report a resize
const observers: FakeResizeObserver[] = []

class FakeResizeObserver {
  callback: ResizeObserverCallback
  observed = new Set<Element>()
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    observers.push(this)
  }
  observe(target: Element) {
    this.observed.add(target)
  }
  unobserve(target: Element) {
    this.observed.delete(target)
  }
  disconnect() {
    this.observed.clear()
  }
}

// Tells the observers of `target` that it is now `height` tall
const resize = (target: HTMLElement, height: number) => {
  observers
    .filter((observer) => observer.observed.has(target))
    .forEach((observer) =>
      observer.callback(
        [
          {
            target,
            borderBoxSize: [{ blockSize: height, inlineSize: 100 }],
          } as unknown as ResizeObserverEntry,
        ],
        observer as unknown as ResizeObserver,
      ),
    )
}

const saved: { restore: () => void }[] = []
beforeEach(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  heights.clear()
  writes.length = 0
  observers.length = 0
  const offsetHeight = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'offsetHeight',
  )
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return heights.get(this.dataset.index ?? '') ?? 0
    },
  })
  // The list's own scroll height, so the engine doesn't clamp its target to
  // a list of no height
  const scrollHeight = Object.getOwnPropertyDescriptor(
    Element.prototype,
    'scrollHeight',
  )
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: Element) {
      return this.getAttribute('data-component') === 'ScrollContainer'
        ? 100_000
        : 0
    },
  })
  const scrollTo = Element.prototype.scrollTo
  Element.prototype.scrollTo = function (
    this: Element,
    options?: ScrollToOptions | number,
  ) {
    if (typeof options === 'object' && options.top !== undefined) {
      writes.push(options.top)
    }
  } as Element['scrollTo']
  const resizeObserver = window.ResizeObserver
  window.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver
  saved.push({
    restore: () => {
      if (offsetHeight) {
        Object.defineProperty(
          HTMLElement.prototype,
          'offsetHeight',
          offsetHeight,
        )
      }
      if (scrollHeight) {
        Object.defineProperty(Element.prototype, 'scrollHeight', scrollHeight)
      }
      Element.prototype.scrollTo = scrollTo
      window.ResizeObserver = resizeObserver
    },
  })
})

const mounted: (() => void)[] = []
afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount())
  saved.splice(0).forEach((s) => s.restore())
})

const config: SC.Config = { ...SC.chatConfig, virtualize: { _tag: 'Off' } }

// Four rows of 200 px, the list restoring row `m2` (it starts at 400) with
// its top `offset` above the view's top
const restoreAt = (
  offset: number,
  hide: boolean = false,
  // Whether the owner renders before `dispatch` returns
  isSync: boolean = false,
) => {
  ;['0', '1', '2', '3'].forEach((index) => heights.set(index, 200))
  const sent: SC.Msg[] = []
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  let model = SC.restoreHandler({ key: 'm2', offset }, hide)(SC.init())
  const draw = () =>
    root.render(
      <ScrollContainer
        model={model}
        config={config}
        count={4}
        getKey={(i) => `m${i}`}
        renderRow={(i) => <div>message {i}</div>}
        header={null}
        footer={null}
        containerRef={{ current: null }}
        className=''
        dispatch={(msg) => {
          // As the program does: the model of the messages in their order
          sent.push(msg)
          model = SC.update(config)(msg, model)[0]
          if (isSync && msg._tag === 'PlacedLate') {
            // eslint-disable-next-line react-dom/no-flush-sync -- such an owner
            flushSync(draw)
          } else {
            draw()
          }
        }}
      />,
    )
  act(draw)
  mounted.push(() => {
    act(() => root.unmount())
    host.remove()
  })
  const row = () =>
    host.querySelector<HTMLElement>('[data-index="2"]') as HTMLElement
  // The owner's next decision for the list
  const decide = (next: (current: SC.Model) => SC.Model) => {
    model = next(model)
    act(draw)
  }
  const list = host.querySelector('[data-component=ScrollContainer]')!
  return { row, list, decide, sent, follow: () => model.follow }
}

describe('a scroll to a row at a stored offset', () => {
  it('lands the stored pixel when the row is as tall as then', () => {
    restoreAt(-150)
    expect(writes.at(-1)).toBe(400 + 150)
  })

  it('keeps the view inside a row drawn shorter than the stored offset', () => {
    // Stored 500 px into the row, which is 200 px tall now: its last pixel
    // lands at the top, not 300 px past it
    restoreAt(-500)
    expect(writes.at(-1)).toBe(400 + 199)
  })

  it('leaves a later scroll of ours alone when the row restored before grows', () => {
    // Restored at a row drawn short, then the reader goes to the newest
    // message: the restored row's images loading meanwhile don't pull the
    // view back to it
    const { row, decide } = restoreAt(-500)
    decide(SC.scrollToHandler({ _tag: 'End' }, 'instant', Date.now()))
    const toEnd = writes.at(-1)
    expect(toEnd).toBeGreaterThan(400 + 500)
    heights.set('2', 900)
    act(() => resize(row(), 900))
    expect(writes.at(-1)).toBe(toEnd)
  })

  it('leaves a row in view where it is when a scroll to it finds it there', () => {
    // Restored at a row drawn short, the reader scrolls, then a scroll to the
    // same row that leaves it where it is when in view (the open's, as the
    // API answers): its images loading don't pull the view to the restored
    // pixel. (jsdom has no layout: every row counts as in view.)
    const { row, decide } = restoreAt(-500)
    decide(SC.readerScrolledHandler)
    const before = writes.length
    decide(
      SC.scrollToHandler(
        { _tag: 'Key', key: 'm2', offset: 0, onlyIfHidden: true },
        'smooth',
        Date.now(),
      ),
    )
    heights.set('2', 900)
    act(() => resize(row(), 900))
    expect(writes.length).toBe(before)
  })

  it('aims again at the stored pixel when the row grows (late images)', () => {
    const { row } = restoreAt(-500)
    expect(writes.at(-1)).toBe(400 + 199)
    heights.set('2', 900)
    act(() => resize(row(), 900))
    expect(writes.at(-1)).toBe(400 + 500)
  })
})

describe('a list placed while the page is frozen', () => {
  // The frames asked for, run by hand: a frozen page runs none, and its
  // clock goes on
  const frames: FrameRequestCallback[] = []
  let now = 0
  const runFrame = (afterMs: number) => {
    now += afterMs
    act(() => frames.splice(0).forEach((frame) => frame(now)))
  }
  // The restore of `m2` hidden, and only the scrolls after its first ones
  const restoreHidden = () => {
    const restored = restoreAt(0, true)
    expect(writes.at(-1)).toBe(400)
    writes.length = 0
    return restored
  }
  const isPlaced = (sent: SC.Msg[]) => sent.some((msg) => msg._tag === 'Placed')

  beforeEach(() => {
    frames.length = 0
    now = 0
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) =>
      frames.push(frame),
    )
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // The view at `top`, as the browser tells it, and the engine's own wait for
  // the end of the scroll over
  const scrolledTo = (list: Element, top: number) =>
    act(() => {
      list.scrollTop = top
      list.dispatchEvent(new Event('scroll'))
      vi.advanceTimersByTime(200)
    })

  it.each([
    { first: 16, second: 16 },
    { first: SC.FROZEN_PLACING_MS, second: 0 },
  ])(
    'shows after two frames, $first and $second ms late, with no more scroll',
    ({ first, second }) => {
      const { sent } = restoreHidden()
      runFrame(first)
      runFrame(second)
      expect(writes).toEqual([])
      expect(isPlaced(sent)).toBe(true)
    },
  )

  it.each([
    { first: SC.FROZEN_PLACING_MS, second: 1 },
    { first: 3000, second: 16 },
    { first: 6000, second: 16 },
    { first: 16, second: 6000 },
  ])(
    'scrolls to the row again before it shows, frames after $first and $second ms',
    ({ first, second }) => {
      const { sent } = restoreHidden()
      runFrame(first)
      runFrame(second)
      expect(writes).toEqual([400])
      expect(isPlaced(sent)).toBe(false)
      runFrame(16)
      runFrame(16)
      expect(isPlaced(sent)).toBe(true)
    },
  )

  it('settles when the scroll again finds the list in place', () => {
    // The settle comes at once then, and must reach the program after the
    // scroll it settles: the list stayed `Restoring` for good otherwise
    const { list, follow } = restoreHidden()
    scrolledTo(list, 400)
    runFrame(6000)
    runFrame(16)
    expect(writes).toEqual([])
    expect(follow()._tag).toBe('Free')
  })

  it('leaves the list to a reader who scrolls once it settled, still hidden', () => {
    const { list, sent, follow } = restoreHidden()
    scrolledTo(list, 400)
    runFrame(16)
    expect(follow()._tag).toBe('Free')
    scrolledTo(list, 250)
    now += 6000
    // The browser hands over the wheel right before the frame: nothing is
    // rendered in between
    act(() => {
      list.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
      frames.splice(0).forEach((frame) => frame(now))
    })
    expect(writes).toEqual([])
    expect(sent.map((msg) => msg._tag)).toContain('PlacedLate')
  })

  it('scrolls once more only, for an owner that renders at once', () => {
    const { sent } = restoreAt(0, true, true)
    writes.length = 0
    runFrame(6000)
    runFrame(16)
    expect(writes).toEqual([400])
    runFrame(16)
    runFrame(16)
    expect(isPlaced(sent)).toBe(true)
  })

  // The scroll of an open: it leaves a row in view where it is
  const open: SC.Target = {
    _tag: 'Key',
    key: 'm2',
    offset: 0,
    onlyIfHidden: true,
  }

  it('scrolls to a row again that is in view now, but not where it goes', () => {
    const { row, decide } = restoreAt(0)
    row().getBoundingClientRect = () => new DOMRect(0, 5000)
    decide(SC.scrollToHandler(open, 'instant', 0, true))
    writes.length = 0
    row().getBoundingClientRect = () => new DOMRect(0, 0)
    runFrame(6000)
    runFrame(16)
    expect(writes).toEqual([400])
  })

  it('leaves a row in view where it is', () => {
    // jsdom has no layout: every row counts as in view
    const { sent, decide } = restoreAt(0)
    decide(SC.scrollToHandler(open, 'instant', 0, true))
    writes.length = 0
    runFrame(6000)
    runFrame(16)
    expect(writes).toEqual([])
    expect(isPlaced(sent)).toBe(false)
    expect(sent.at(-1)).toMatchObject({ _tag: 'PlacedLate', aimedKey: null })
  })
})
