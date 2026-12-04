/*! MIT License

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
SOFTWARE.

The momentum detection is ported from wheel-gestures
(https://github.com/xiel/wheel-gestures, `src/wheel-gestures/wheel-gestures.ts`),
Copyright (c) 2020 Felix Leupold, MIT License. */
import * as O from 'fp-ts/Option'

// Note [Trackpad gestures]
// ~~~~~~~~~~~~~~~~~~~~~~~~
// A two-finger swipe on a trackpad sends no pointer events, only a stream
// of `wheel` events; after the fingers lift, the stream goes on for a
// second or more with decaying deltas (the momentum). To follow the fingers
// and release where they lift, the gallery needs to know where one gesture
// ends, when its momentum starts, and when a new swipe starts during the
// momentum of the last one. wheel-gestures does this
// (https://github.com/xiel/wheel-gestures,
// `src/wheel-gestures/wheel-gestures.ts`, MIT); this is its detection, as a
// pure fold over the events (no timers, no event bus):
//
// - the events are merged in pairs, and each pair's velocity is compared
//   with the pair before (its acceleration factor);
// - momentum is the last 5 factors all within 0.6 to 0.96 (a steady
//   decay), or both axes decaying at exactly the same rate; or the event
//   says so (`WheelEvent.momentum` where a browser has it); or, on Windows,
//   the zero event with a `deltaX` of -0 that tells the fingers lifted;
// - a gesture ends when no event comes for `endTimeoutMs`, which follows
//   the spacing of the events (400 ms after the first one, then about
//   twice their spacing, at least 100 ms, until momentum, then about their
//   spacing): the caller runs that timer;
// - during momentum, an event more than twice as large as the one before
//   is a new swipe.
//
// One addition: that event must also be more than twice as fast (px per ms
// since the event before). A busy main thread makes the browser merge
// queued wheel events into one larger event, which is not faster; fingers
// that move again are both. Without it, the momentum tail of a swipe could
// start a new swipe while the strip slides.

export type Vec = [number, number]

// One `wheel` event, in px
export type WheelSample = {
  dx: number
  dy: number
  // `Event.timeStamp` (ms)
  time: number
  // `WheelEvent.momentum`, where the browser has it
  momentum: O.Option<boolean>
}

type TimedDelta = { delta: Vec; time: number }

export type WheelFold = {
  isMomentum: boolean
  lastAbsDelta: number
  // px/ms of the last event, since the one before (the addition above)
  lastRate: number
  lastTime: number
  // px/ms of the last merged pair
  velocity: Vec
  accelerationFactors: Vec[]
  toMerge: TimedDelta[]
  lastMerged: O.Option<TimedDelta>
  // The gesture ends when no event comes for this long
  endTimeoutMs: number
  // Windows (Blink) sent the zero event of fingers lifting
  isFingerUp: boolean
  // Velocity was computed from a merged pair already
  hasStarted: boolean
}

export type WheelStep = {
  fold: WheelFold
  // This event started a gesture (the first one, or a new swipe during
  // the momentum of the last)
  isNewGesture: boolean
  // The momentum was recognised at this event: the fingers lifted
  isMomentumStart: boolean
}

const ACC_FACTOR_MIN = 0.6
const ACC_FACTOR_MAX = 0.96
const EVENTS_TO_MERGE = 2
const EVENTS_TO_ANALYZE = 5
const END_TIMEOUT_START_MS = 400
const DELTA_MAX_ABS = 700

const clampDelta = (delta: number): number =>
  Math.min(DELTA_MAX_ABS, Math.max(-DELTA_MAX_ABS, delta))

const absMax = (vec: Vec): number =>
  Math.max(Math.abs(vec[0]), Math.abs(vec[1]))

const freshFold = (time: number): WheelFold => ({
  isMomentum: false,
  lastAbsDelta: Infinity,
  lastRate: Infinity,
  lastTime: time,
  velocity: [0, 0],
  accelerationFactors: [],
  toMerge: [],
  lastMerged: O.none,
  endTimeoutMs: END_TIMEOUT_START_MS,
  isFingerUp: false,
  hasStarted: false,
})

// The event spacing, rounded up and a bit more; doubled (and at least
// 100 ms) before momentum, as fingers pause more than momentum does
const endTimeoutAfter = (deltaTime: number, isMomentum: boolean): number => {
  const spacing = Math.ceil(deltaTime / 10) * 10 * 1.2
  const timeout = isMomentum ? spacing : Math.max(100, spacing * 2)
  return Math.min(1000, Math.round(timeout))
}

const isInMomentumRange = (factor: number): boolean =>
  factor === 0 || (factor <= ACC_FACTOR_MAX && factor >= ACC_FACTOR_MIN)

const detectMomentum = (fold: WheelFold): WheelFold => {
  if (fold.accelerationFactors.length < EVENTS_TO_ANALYZE) {
    return fold
  } else if (fold.isFingerUp && absMax(fold.velocity) >= 0.2) {
    return { ...fold, isFingerUp: false, isMomentum: true }
  } else {
    const recent = fold.accelerationFactors.slice(-EVENTS_TO_ANALYZE)
    const isDecaying = recent.every(([fx, fy]) => {
      // Both axes decelerating at exactly the same rate: momentum
      const isSameFactor = fx !== 0 && fx < 1 && fx === fy
      return isSameFactor || (isInMomentumRange(fx) && isInMomentumRange(fy))
    })
    return {
      ...fold,
      isFingerUp: false,
      isMomentum: fold.isMomentum || isDecaying,
      accelerationFactors: recent,
    }
  }
}

// Merges the events in pairs; each new pair updates the velocity, its
// acceleration factor and the end timeout
const mergeEvents = (
  fold: WheelFold,
  hasNativeMomentum: boolean,
): WheelFold => {
  if (fold.toMerge.length < EVENTS_TO_MERGE) {
    if (fold.hasStarted) {
      return fold
    } else {
      // Before the first pair: the speed of the first event over the
      // starting timeout
      const last = fold.toMerge[fold.toMerge.length - 1]
      return last === undefined
        ? fold
        : {
            ...fold,
            velocity: [
              last.delta[0] / fold.endTimeoutMs,
              last.delta[1] / fold.endTimeoutMs,
            ],
          }
    }
  } else {
    const merged: TimedDelta = {
      delta: [
        fold.toMerge.reduce((sum, d) => sum + d.delta[0], 0),
        fold.toMerge.reduce((sum, d) => sum + d.delta[1], 0),
      ],
      time:
        fold.toMerge.reduce((sum, d) => sum + d.time, 0) / fold.toMerge.length,
    }
    const withPair: WheelFold = O.isSome(fold.lastMerged)
      ? updateVelocity(fold, fold.lastMerged.value, merged)
      : fold
    const next: WheelFold = {
      ...withPair,
      toMerge: [],
      lastMerged: O.some(merged),
      hasStarted: true,
    }
    return !next.isMomentum && !hasNativeMomentum ? detectMomentum(next) : next
  }
}

const updateVelocity = (
  fold: WheelFold,
  previous: TimedDelta,
  latest: TimedDelta,
): WheelFold => {
  const deltaTime = latest.time - previous.time
  if (deltaTime <= 0) {
    return fold
  } else {
    const velocity: Vec = [
      latest.delta[0] / deltaTime,
      latest.delta[1] / deltaTime,
    ]
    const factor: Vec = [
      velocity[0] / (fold.velocity[0] || 1),
      velocity[1] / (fold.velocity[1] || 1),
    ]
    return {
      ...fold,
      velocity,
      accelerationFactors: [...fold.accelerationFactors, factor],
      endTimeoutMs: endTimeoutAfter(deltaTime, fold.isMomentum),
    }
  }
}

// Folds one `wheel` event into the gesture under way (`none` when the last
// one ended, see `endTimeoutMs`)
export const foldWheel = (
  current: O.Option<WheelFold>,
  sample: WheelSample,
): WheelStep => {
  const delta: Vec = [clampDelta(sample.dx), clampDelta(sample.dy)]
  const deltaAbs = absMax(delta)
  const nativeMomentum = sample.momentum
  const rate = (fold: WheelFold): number =>
    deltaAbs / Math.max(1, sample.time - fold.lastTime)
  const isNewSwipe = (fold: WheelFold): boolean =>
    fold.isMomentum &&
    (O.isSome(nativeMomentum)
      ? nativeMomentum.value === false
      : deltaAbs > Math.max(2, fold.lastAbsDelta * 2) &&
        rate(fold) > fold.lastRate * 2)
  const [start, isNewGesture] = O.isNone(current)
    ? [freshFold(sample.time), true]
    : isNewSwipe(current.value)
      ? [freshFold(sample.time), true]
      : [current.value, false]
  if (O.isNone(nativeMomentum) && deltaAbs === 0 && Object.is(sample.dx, -0)) {
    // The zero event of fingers lifting (Windows): no move, so it changes
    // nothing but the momentum detection
    return {
      fold: { ...start, isFingerUp: true },
      isNewGesture,
      isMomentumStart: false,
    }
  } else {
    const withEvent: WheelFold = {
      ...start,
      isMomentum: O.isSome(nativeMomentum)
        ? nativeMomentum.value
        : start.isMomentum,
      isFingerUp: O.isSome(nativeMomentum) ? false : start.isFingerUp,
      lastAbsDelta: deltaAbs,
      lastRate: rate(start),
      lastTime: sample.time,
      toMerge: [...start.toMerge, { delta, time: sample.time }],
    }
    const fold = mergeEvents(withEvent, O.isSome(nativeMomentum))
    return {
      fold,
      isNewGesture,
      isMomentumStart: !start.isMomentum && fold.isMomentum,
    }
  }
}
