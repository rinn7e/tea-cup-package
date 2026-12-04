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

import * as Wheel from '../src/wheel-gesture'

// Wheel events of a trackpad: `deltaX` px every `every` ms
const events = (deltas: number[], start = 0, every = 16): Wheel.WheelSample[] =>
  deltas.map((dx, i) => ({
    dx,
    dy: 0,
    time: start + i * every,
    momentum: O.none,
  }))

const foldAll = (samples: Wheel.WheelSample[]): Wheel.WheelStep[] =>
  samples.reduce<Wheel.WheelStep[]>(
    (steps, sample) => [
      ...steps,
      Wheel.foldWheel(
        steps.length === 0 ? O.none : O.some(steps[steps.length - 1].fold),
        sample,
      ),
    ],
    [],
  )

// A swipe of the fingers, then its momentum: decaying by 0.85 an event
const fingers = [4, 8, 14, 20, 24, 26, 26, 25, 24, 22]
const momentum = Array.from({ length: 30 }, (_, i) => 20 * Math.pow(0.85, i))

describe('foldWheel', () => {
  it('starts a gesture at the first event only', () => {
    const steps = foldAll(events(fingers))
    expect(steps.map((s) => s.isNewGesture)).toEqual([
      true,
      ...fingers.slice(1).map(() => false),
    ])
  })

  it('recognises the momentum once, after the fingers lift', () => {
    const steps = foldAll(events([...fingers, ...momentum]))
    const starts = steps.flatMap((s, i) => (s.isMomentumStart ? [i] : []))
    expect(starts).toHaveLength(1)
    expect(starts[0]).toBeGreaterThanOrEqual(fingers.length)
    expect(steps[steps.length - 1].fold.isMomentum).toBe(true)
  })

  it('takes a diagonal decay at the same rate on both axes for momentum', () => {
    // Each pair of events is half as fast as the one before: too fast a
    // decay for one axis alone, but the same on both is momentum
    const decay = Array.from(
      { length: 16 },
      (_, i) => 40 * Math.pow(Math.SQRT1_2, i),
    )
    const diagonal = events(decay).map((e) => ({ ...e, dy: e.dx }))
    expect(foldAll(diagonal).some((s) => s.isMomentumStart)).toBe(true)
    expect(foldAll(events(decay)).some((s) => s.isMomentumStart)).toBe(false)
  })

  it('takes the zero event of fingers lifting as the start of momentum', () => {
    const steady = events(Array.from({ length: 14 }, () => 20))
    const last = steady[steady.length - 1]
    const lift = events([-0], last.time + 16)
    const after = events([20, 20, 20, 20], last.time + 32)
    const steps = foldAll([...steady, ...lift, ...after])
    // The lift itself moves nothing
    expect(steps[steady.length].fold.isFingerUp).toBe(true)
    expect(steps.some((s) => s.isMomentumStart)).toBe(true)
    // Without it, the same steady events are fingers still on the trackpad
    expect(foldAll([...steady, ...after]).some((s) => s.isMomentumStart)).toBe(
      false,
    )
  })

  it('does not take a slow, steady drag for momentum', () => {
    const steps = foldAll(events(Array.from({ length: 40 }, () => 3)))
    expect(steps.some((s) => s.isMomentumStart)).toBe(false)
  })

  it('takes fingers moving again during momentum as a new swipe', () => {
    const tail = events([...fingers, ...momentum.slice(0, 20)])
    const last = tail[tail.length - 1]
    const again = events([30, 40], last.time + 16)
    const steps = foldAll([...tail, ...again])
    expect(steps[tail.length].isNewGesture).toBe(true)
  })

  it('does not take merged momentum events for a new swipe', () => {
    const tail = events([...fingers, ...momentum.slice(0, 20)])
    const last = tail[tail.length - 1]
    // The browser merged three queued events: larger, but not faster
    const merged: Wheel.WheelSample = {
      dx: 3 * momentum[20],
      dy: 0,
      time: last.time + 48,
      momentum: O.none,
    }
    const steps = foldAll([...tail, merged])
    expect(steps[steps.length - 1].isNewGesture).toBe(false)
  })

  it('follows the momentum the browser reports', () => {
    const steps = foldAll([
      ...events([10, 20]),
      { dx: 15, dy: 0, time: 40, momentum: O.some(true) },
    ])
    expect(steps[2].isMomentumStart).toBe(true)
  })

  it('shortens the end timeout to the spacing of the events', () => {
    const steps = foldAll(events([...fingers, ...momentum]))
    expect(steps[0].fold.endTimeoutMs).toBe(400)
    expect(steps[steps.length - 1].fold.endTimeoutMs).toBeLessThan(100)
  })
})
