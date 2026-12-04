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

import * as Gallery from '../src'
import * as Trackpad from '../src/trackpad'
import * as Wheel from '../src/wheel-gesture'

// Wheel sequences shaped like a two-finger swipe on a Mac trackpad: an
// event every 16 ms, the fingers speeding up then slowing, then the
// momentum decaying by 0.85 an event. `deltaX` > 0: fingers moving left,
// toward the next item.
const fingers = [4, 8, 14, 20, 24, 26, 26, 25, 24, 22]
const momentum = Array.from({ length: 30 }, (_, i) => 20 * Math.pow(0.85, i))
const slowDrag = Array.from({ length: 20 }, () => 3)

const events = (
  deltas: number[],
  options: { start?: number; vertical?: boolean } = {},
): Wheel.WheelSample[] =>
  deltas.map((delta, i) => ({
    dx: options.vertical === true ? 0 : delta,
    dy: options.vertical === true ? delta : 0,
    time: (options.start ?? 0) + i * 16,
    momentum: O.none,
  }))

const swipeOnly = (isHorizontal: boolean): Trackpad.TrackpadDecision =>
  isHorizontal ? 'Swipe' : 'Ignore'

// Folds the events in order; the actions of every event, the last state
const play = (
  mode: Gallery.TrackpadSwipe,
  samples: Wheel.WheelSample[],
  decide = swipeOnly,
) =>
  samples.reduce<{
    state: Trackpad.TrackpadState
    steps: Trackpad.TrackpadStep[]
  }>(
    ({ state, steps }, sample) => {
      const step = Trackpad.foldTrackpad(state, sample, mode, decide)
      return { state: step.state, steps: [...steps, step] }
    },
    { state: Trackpad.idleTrackpad, steps: [] },
  )

const actionsOf = (steps: Trackpad.TrackpadStep[]) =>
  steps.flatMap((step) => step.actions)

const tags = (actions: Trackpad.TrackpadAction[]) => actions.map((a) => a._tag)

describe('Step: one gesture, one step', () => {
  it('slides once a swipe went far enough, whatever its momentum', () => {
    const { steps } = play('Step', events([...fingers, ...momentum]))
    expect(actionsOf(steps)).toEqual([{ _tag: 'Step', dir: 'Next' }])
  })

  it('goes back with fingers moving right', () => {
    const { steps } = play('Step', events(fingers.map((d) => -d)))
    expect(actionsOf(steps)).toEqual([{ _tag: 'Step', dir: 'Prev' }])
  })

  it('does not slide for a short swipe', () => {
    const { steps, state } = play('Step', events([5, 10, 10, 5]))
    expect(actionsOf(steps)).toEqual([])
    expect(Trackpad.endTrackpad(state).actions).toEqual([])
  })

  it('steps once per swipe, also for a swipe during the last momentum', () => {
    const first = events([...fingers, ...momentum.slice(0, 20)])
    const last = first[first.length - 1]
    const second = events([30, 40, 40, 30, 20], { start: last.time + 16 })
    const { steps } = play('Step', [...first, ...second])
    expect(tags(actionsOf(steps))).toEqual(['Step', 'Step'])
  })

  it('prevents every event of a swipe, momentum included', () => {
    const { steps } = play('Step', events([...fingers, ...momentum]))
    expect(steps.every((step) => step.preventDefault)).toBe(true)
  })
})

describe('Follow: the strip under the fingers', () => {
  it('follows the summed travel, then releases once at the momentum', () => {
    const { steps } = play('Follow', events([...fingers, ...momentum]))
    const actions = actionsOf(steps)
    expect(actions[0]).toEqual({ _tag: 'Start' })
    // The moves follow the sum of the deltas, the other way
    expect(actions[1]).toEqual({ _tag: 'Move', travel: -4 })
    expect(actions[2]).toEqual({ _tag: 'Move', travel: -12 })
    const releases = actions.filter((a) => a._tag === 'Release')
    expect(releases).toHaveLength(1)
    const release = releases[0] as { travel: number; velocity: number }
    expect(release.travel).toBeLessThan(-150)
    // Toward the next item, at the speed of the fingers
    expect(release.velocity).toBeLessThan(-0.4)
    // Nothing after the release: the tail is spent
    expect(actions[actions.length - 1]._tag).toBe('Release')
    expect(tags(actions).filter((t) => t === 'Start')).toHaveLength(1)
  })

  it('releases a swipe without momentum when the gesture ends', () => {
    const { steps, state } = play('Follow', events(slowDrag))
    expect(tags(actionsOf(steps)).includes('Release')).toBe(false)
    const ended = Trackpad.endTrackpad(state)
    expect(ended.actions).toHaveLength(1)
    expect(ended.actions[0]).toMatchObject({ _tag: 'Release', travel: -60 })
    expect(ended.state).toEqual(Trackpad.idleTrackpad)
  })

  it('starts a new follow for a swipe during the last momentum', () => {
    const first = events([...fingers, ...momentum.slice(0, 20)])
    const last = first[first.length - 1]
    const second = events([30, 40, 40, 30, 20], { start: last.time + 16 })
    const { steps, state } = play('Follow', [...first, ...second])
    const allTags = [
      ...tags(actionsOf(steps)),
      ...tags(Trackpad.endTrackpad(state).actions),
    ]
    expect(allTags.filter((t) => t === 'Start')).toHaveLength(2)
    expect(allTags.filter((t) => t === 'Release')).toHaveLength(2)
  })

  it('prevents every event of a swipe, momentum included', () => {
    const { steps } = play('Follow', events([...fingers, ...momentum]))
    expect(steps.every((step) => step.preventDefault)).toBe(true)
  })
})

describe('what is not a swipe', () => {
  it('leaves a vertical gesture alone, in both modes', () => {
    for (const mode of ['Step', 'Follow'] as const) {
      const { steps } = play(mode, events(fingers, { vertical: true }))
      expect(actionsOf(steps)).toEqual([])
      expect(steps.some((step) => step.preventDefault)).toBe(false)
    }
  })

  it('leaves a gesture the view decides to ignore (ctrl + wheel)', () => {
    const { steps } = play('Follow', events(fingers), () => 'Ignore')
    expect(actionsOf(steps)).toEqual([])
    expect(steps.some((step) => step.preventDefault)).toBe(false)
  })

  it('hands a zoom to the view, and ends it with the gesture', () => {
    const { steps, state } = play('Follow', events(fingers), () => 'Zoom')
    expect(actionsOf(steps)).toEqual([])
    expect(steps.every((step) => step.preventDefault)).toBe(true)
    expect(Trackpad.endTrackpad(state).actions).toEqual([{ _tag: 'EndZoom' }])
  })
})
