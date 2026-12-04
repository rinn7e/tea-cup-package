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
import * as O from 'fp-ts/Option'
import { describe, expect, it } from 'vitest'

import * as Gesture from '../src/gesture'
import { config } from './builder'

const swipe = config().swipe

const facts = (
  overrides: Partial<Gesture.PressFacts> = {},
): Gesture.PressFacts => ({
  dx: 0,
  dy: 0,
  pointerType: 'touch',
  isOnZoomed: false,
  isAtEdge: () => false,
  isSwipeLocked: false,
  ...overrides,
})

describe('decidePress', () => {
  it('waits for the slop', () => {
    expect(Gesture.decidePress(facts({ dx: 6, dy: 6 }), swipe)).toBe(
      'Undecided',
    )
  })

  it('reads a mostly horizontal touch as a swipe', () => {
    expect(Gesture.decidePress(facts({ dx: -12, dy: 4 }), swipe)).toBe('Swipe')
  })

  it('leaves a vertical move to the content', () => {
    expect(Gesture.decidePress(facts({ dx: 3, dy: 12 }), swipe)).toBe('Other')
  })

  it('never swipes with a mouse, or while locked', () => {
    expect(
      Gesture.decidePress(facts({ dx: 30, pointerType: 'mouse' }), swipe),
    ).toBe('Other')
    expect(
      Gesture.decidePress(facts({ dx: 30, isSwipeLocked: true }), swipe),
    ).toBe('Other')
  })

  it('pans a zoomed item, and swipes only from its edge', () => {
    const zoomed = facts({ dx: -20, isOnZoomed: true })
    expect(Gesture.decidePress(zoomed, swipe)).toBe('Pan')
    expect(
      Gesture.decidePress(
        { ...zoomed, isAtEdge: (dir) => dir === 'Next' },
        swipe,
      ),
    ).toBe('Swipe')
    // At the other edge, this way still pans
    expect(
      Gesture.decidePress(
        { ...zoomed, isAtEdge: (dir) => dir === 'Prev' },
        swipe,
      ),
    ).toBe('Pan')
  })
})

describe('followOffset', () => {
  it('moves with the finger where there is an item', () => {
    expect(Gesture.followOffset(-120, 400, () => true)).toBe(-120)
  })

  it('resists past an end, less and less, never a whole width', () => {
    const offsets = [50, 200, 800, 4000].map((dx) =>
      Gesture.followOffset(dx, 400, () => false),
    )
    offsets.forEach((offset, i) => {
      expect(offset).toBeGreaterThan(0)
      expect(offset).toBeLessThan([50, 200, 800, 4000][i])
      expect(offset).toBeLessThan(400)
    })
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b))
  })
})

describe('releaseVelocity', () => {
  it('is 0 without moves', () => {
    expect(Gesture.releaseVelocity([{ x: 0, y: 0, time: 0 }])).toBe(0)
  })

  it('reads a flick from the last moves of a slow start', () => {
    const samples = [
      { x: 0, y: 0, time: 0 },
      { x: -10, y: 0, time: 400 },
      { x: -60, y: 0, time: 450 },
    ]
    expect(Gesture.releaseVelocity(samples)).toBeCloseTo(-1)
  })

  it('keeps the press and the last moves only', () => {
    const samples = [0, 100, 200, 300, 400, 500].reduce<Gesture.TimedPoint[]>(
      (acc, time) => Gesture.addSample(acc, { x: time, y: 0, time }),
      [],
    )
    expect(samples.map((s) => s.time)).toEqual([0, 300, 400, 500])
  })
})

describe('decideRelease', () => {
  const always = () => true

  it('moves on past the share, toward the travel', () => {
    expect(
      Gesture.decideRelease(
        { dx: -60, velocity: 0, width: 400 },
        swipe,
        always,
      ),
    ).toEqual(O.some('Next'))
    expect(
      Gesture.decideRelease({ dx: 60, velocity: 0, width: 400 }, swipe, always),
    ).toEqual(O.some('Prev'))
  })

  it('springs back under the share, unless it flicks that way', () => {
    expect(
      Gesture.decideRelease(
        { dx: -40, velocity: 0.1, width: 400 },
        swipe,
        always,
      ),
    ).toEqual(O.none)
    expect(
      Gesture.decideRelease(
        { dx: -40, velocity: -0.5, width: 400 },
        swipe,
        always,
      ),
    ).toEqual(O.some('Next'))
    // A flick back the other way at the end
    expect(
      Gesture.decideRelease(
        { dx: -40, velocity: 0.5, width: 400 },
        swipe,
        always,
      ),
    ).toEqual(O.none)
  })

  it('springs back where there is no item', () => {
    expect(
      Gesture.decideRelease(
        { dx: 300, velocity: 2, width: 400 },
        swipe,
        () => false,
      ),
    ).toEqual(O.none)
  })
})

describe('isDoubleTap', () => {
  const first = { at: { x: 0, y: 0 }, time: 0 }

  it('is a near second tap in time', () => {
    expect(
      Gesture.isDoubleTap(first, { at: { x: 10, y: 5 }, time: 200 }, 250),
    ).toBe(true)
  })

  it('is not a late or far one', () => {
    expect(
      Gesture.isDoubleTap(first, { at: { x: 0, y: 0 }, time: 300 }, 250),
    ).toBe(false)
    expect(
      Gesture.isDoubleTap(first, { at: { x: 100, y: 0 }, time: 100 }, 250),
    ).toBe(false)
  })
})

describe('wheelPx', () => {
  it('converts lines and pages', () => {
    expect(Gesture.wheelPx(3, 0, 800)).toBe(3)
    expect(Gesture.wheelPx(3, 1, 800)).toBe(48)
    expect(Gesture.wheelPx(1, 2, 800)).toBe(800)
  })
})

describe('swipe down', () => {
  const down = facts({ dx: 3, dy: 14, canDismiss: true })

  it('is a dismiss for a mostly downward touch where it may dismiss', () => {
    expect(Gesture.decidePress(down, swipe)).toBe('Dismiss')
  })

  it('is not one upward, with a mouse, where it may not, or on a zoomed item', () => {
    expect(Gesture.decidePress({ ...down, dy: -14 }, swipe)).toBe('Other')
    expect(Gesture.decidePress({ ...down, pointerType: 'mouse' }, swipe)).toBe(
      'Other',
    )
    expect(Gesture.decidePress({ ...down, canDismiss: false }, swipe)).toBe(
      'Other',
    )
    expect(Gesture.decidePress({ ...down, isOnZoomed: true }, swipe)).toBe(
      'Pan',
    )
  })

  it('dismisses past the share of the height or on a downward flick', () => {
    expect(
      Gesture.isDismiss({ dy: 130, velocity: 0, height: 800 }, swipe),
    ).toBe(true)
    expect(
      Gesture.isDismiss({ dy: 20, velocity: 0.5, height: 800 }, swipe),
    ).toBe(true)
    expect(
      Gesture.isDismiss({ dy: 60, velocity: 0.1, height: 800 }, swipe),
    ).toBe(false)
    expect(
      Gesture.isDismiss({ dy: -200, velocity: 1, height: 800 }, swipe),
    ).toBe(false)
  })

  it('shrinks the item a little and fades the backdrop with the distance', () => {
    const near = Gesture.dismissLook(40, 800)
    const far = Gesture.dismissLook(400, 800)
    expect(far.scale).toBeLessThan(near.scale)
    expect(far.scale).toBeGreaterThanOrEqual(0.8)
    expect(far.backdropOpacity).toBeLessThan(near.backdropOpacity)
    expect(Gesture.dismissLook(0, 800)).toEqual({
      scale: 1,
      backdropOpacity: 1,
    })
  })

  it('resists an upward drag', () => {
    expect(Gesture.dismissOffset(100, 800)).toBe(100)
    const up = Gesture.dismissOffset(-100, 800)
    expect(up).toBeLessThan(0)
    expect(up).toBeGreaterThan(-100)
  })
})
