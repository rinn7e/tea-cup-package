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

import { type TimedPoint, addSample, releaseVelocity } from './gesture'
import { type Dir, type TrackpadSwipe } from './type'
import { type WheelFold, type WheelSample, foldWheel } from './wheel-gesture'

// Note [Trackpad swipes]
// ~~~~~~~~~~~~~~~~~~~~~~
// A two-finger swipe on a trackpad is a gesture of `wheel` events (Note
// [Trackpad gestures] in `wheel-gesture.ts` tells where one ends and when
// its momentum starts). What a gesture does is decided at its first event,
// by the view (`decide`): it zooms or pans a picture, it is a swipe of the
// gallery, or it is left to the content (a vertical scroll, a ctrl + wheel
// elsewhere). A swipe is then, by `Config.trackpadSwipe`:
//
// - `Step`: one gesture, one step. Its travel is summed, and once it goes
//   `STEP_PX` mostly across, the gallery slides once; the rest of the
//   gesture, its momentum too, is spent.
// - `Follow`: the strip follows the summed travel of the fingers, as in the
//   Photos app of a Mac. The browser tells nothing when the fingers lift,
//   so the release is a guess: the first event of the momentum (or the end
//   of a gesture without one, when the fingers stopped before lifting).
//   There the travel and the speed decide, as for a touch release, and the
//   rest of the momentum is spent.
//
// Either way a gesture steps at most once, a new swipe during the momentum
// of the last starts a new gesture, and every event of a swipe is
// `preventDefault`ed, so the browser never takes it as a history back or
// forward.

// The travel a `Step` swipe needs before it slides
export const STEP_PX = 60

export type TrackpadMode =
  // No gesture, or one left to the content
  | 'Ignore'
  // Zooming or panning a picture: the view does it
  | 'Zoom'
  | 'Step'
  | 'Follow'
  // Stepped or released: the rest of the gesture does nothing
  | 'Spent'

export type TrackpadState = {
  fold: O.Option<WheelFold>
  mode: TrackpadMode
  // Summed travel of the strip (px; fingers moving left are negative,
  // toward the next item) and across it
  travelX: number
  travelY: number
  // `Follow`: the travel over time, for the speed at the release
  samples: TimedPoint[]
}

export const idleTrackpad: TrackpadState = {
  fold: O.none,
  mode: 'Ignore',
  travelX: 0,
  travelY: 0,
  samples: [],
}

export type TrackpadAction =
  // `Follow`: a swipe starts (`SwipeStarted`)
  | { _tag: 'Start' }
  // `Follow`: the strip is under the fingers at `travel`
  | { _tag: 'Move'; travel: number }
  // `Follow`: the fingers lifted (`SwipeReleased`)
  | { _tag: 'Release'; travel: number; velocity: number }
  // `Step`: slide once (`Go`)
  | { _tag: 'Step'; dir: Dir }
  // `Zoom`: the zoom gesture ended, commit it
  | { _tag: 'EndZoom' }

export type TrackpadStep = {
  state: TrackpadState
  actions: TrackpadAction[]
  // Whether the view prevents the event's default (a history swipe, a
  // scroll of the page)
  preventDefault: boolean
  // This event started a gesture (`decide` was asked)
  isNewGesture: boolean
}

// What a new gesture is, decided by the view from its first event
export type TrackpadDecision = 'Zoom' | 'Swipe' | 'Ignore'

// Ends what the gesture under way does: a follow is released where it is,
// a zoom committed
const endGesture = (state: TrackpadState): TrackpadAction[] => {
  switch (state.mode) {
    case 'Follow':
      return [
        {
          _tag: 'Release',
          travel: state.travelX,
          velocity: releaseVelocity(state.samples),
        },
      ]
    case 'Zoom':
      return [{ _tag: 'EndZoom' }]
    case 'Ignore':
    case 'Step':
    case 'Spent':
      return []
  }
}

// Folds one `wheel` event (px) into the trackpad gesture
export const foldTrackpad = (
  current: TrackpadState,
  sample: WheelSample,
  swipe: TrackpadSwipe,
  decide: (isHorizontal: boolean) => TrackpadDecision,
): TrackpadStep => {
  const step = foldWheel(current.fold, sample)
  const isHorizontal = Math.abs(sample.dx) > Math.abs(sample.dy)
  const ended = step.isNewGesture ? endGesture(current) : []
  const start: TrackpadState = step.isNewGesture
    ? (() => {
        const decision = decide(isHorizontal)
        const mode: TrackpadMode =
          decision === 'Swipe' ? swipe : decision === 'Zoom' ? 'Zoom' : 'Ignore'
        return {
          fold: O.some(step.fold),
          mode,
          travelX: 0,
          travelY: 0,
          samples: [{ x: 0, y: 0, time: sample.time }],
        }
      })()
    : { ...current, fold: O.some(step.fold) }
  const started: TrackpadAction[] =
    step.isNewGesture && start.mode === 'Follow' ? [{ _tag: 'Start' }] : []
  // Fingers moving left scroll right (`deltaX` > 0): the strip goes left
  const travelX = start.travelX - sample.dx
  const travelY = start.travelY - sample.dy
  switch (start.mode) {
    case 'Ignore':
      return {
        state: start,
        actions: ended,
        preventDefault: false,
        isNewGesture: step.isNewGesture,
      }
    case 'Zoom':
      return {
        state: start,
        actions: ended,
        preventDefault: true,
        isNewGesture: step.isNewGesture,
      }
    case 'Spent':
      // The tail of a gesture that stepped or was released
      return {
        state: start,
        actions: ended,
        preventDefault: isHorizontal,
        isNewGesture: step.isNewGesture,
      }
    case 'Step': {
      const isFar =
        Math.abs(travelX) > STEP_PX && Math.abs(travelX) > 2 * Math.abs(travelY)
      return isFar
        ? {
            state: { ...start, mode: 'Spent', travelX, travelY },
            actions: [
              ...ended,
              { _tag: 'Step', dir: travelX < 0 ? 'Next' : 'Prev' },
            ],
            preventDefault: true,
            isNewGesture: step.isNewGesture,
          }
        : {
            state: { ...start, travelX, travelY },
            actions: ended,
            preventDefault: true,
            isNewGesture: step.isNewGesture,
          }
    }
    case 'Follow': {
      const samples = addSample(start.samples, {
        x: travelX,
        y: travelY,
        time: sample.time,
      })
      const moved: TrackpadAction = { _tag: 'Move', travel: travelX }
      return step.isMomentumStart
        ? {
            // The fingers lifted: released with the speed they had
            state: { ...start, mode: 'Spent', travelX, travelY, samples },
            actions: [
              ...ended,
              ...started,
              moved,
              {
                _tag: 'Release',
                travel: travelX,
                velocity: -step.fold.velocity[0],
              },
            ],
            preventDefault: true,
            isNewGesture: step.isNewGesture,
          }
        : {
            state: { ...start, travelX, travelY, samples },
            actions: [...ended, ...started, moved],
            preventDefault: true,
            isNewGesture: step.isNewGesture,
          }
    }
  }
}

// No event came for the gesture's timeout (`WheelFold.endTimeoutMs`): it
// ended. A follow that never reached momentum (the fingers stopped, then
// lifted) is released here.
export const endTrackpad = (
  state: TrackpadState,
): { state: TrackpadState; actions: TrackpadAction[] } => ({
  state: idleTrackpad,
  actions: endGesture(state),
})
