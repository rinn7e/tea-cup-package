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

import { type Dir, type Point, type SwipeConfig } from './type'

// The pure half of the gestures: what a press is, where the strip follows
// the finger, and where a release goes. The view (`component.tsx`) feeds
// them pointer and wheel positions; `update` and the tests call them too.

// A position of the pointer and when it was there (`Event.timeStamp`)
export type TimedPoint = { x: number; y: number; time: number }

// The direction a horizontal travel goes toward: a finger moving left
// brings the next item in
export const dirOfTravel = (dx: number): Dir => (dx < 0 ? 'Next' : 'Prev')

// Reading a press
// ---------------------------------

// What a press turned out to be once it travelled past the slop:
// - `Swipe`: it moves the strip (touch or pen, mostly horizontal);
// - `Pan`: it moves a zoomed item;
// - `Other`: it is left to the content and the browser (a vertical scroll
//   of a text, a mouse drag over an item that isn't zoomed);
// - `Dismiss`: it drags the item down to close (touch or pen, mostly
//   downward, where `canDismiss`).
export type PressKind = 'Undecided' | 'Swipe' | 'Pan' | 'Dismiss' | 'Other'

export type PressFacts = {
  // Travel since the press (px)
  dx: number
  dy: number
  // `PointerEvent.pointerType`
  pointerType: string
  // The press started on the current item while it is zoomed
  isOnZoomed: boolean
  // A zoomed item can't pan any further toward this direction
  isAtEdge: (dir: Dir) => boolean
  // Swipes are off (`LockSwipe`, a single item)
  isSwipeLocked: boolean
  // A swipe down may dismiss here: on, not locked, not in a text scrolled
  // away from its top
  canDismiss: boolean
}

export const decidePress = (
  facts: PressFacts,
  config: SwipeConfig,
): PressKind => {
  const isHorizontal = Math.abs(facts.dx) > Math.abs(facts.dy)
  const canSwipe = facts.pointerType !== 'mouse' && !facts.isSwipeLocked
  if (Math.hypot(facts.dx, facts.dy) < config.slopPx) {
    return 'Undecided'
  } else if (facts.isOnZoomed) {
    // A pan, until it reaches the item's edge: then a horizontal travel
    // past it swipes
    return canSwipe && isHorizontal && facts.isAtEdge(dirOfTravel(facts.dx))
      ? 'Swipe'
      : 'Pan'
  } else if (canSwipe && isHorizontal) {
    return 'Swipe'
  } else if (
    facts.pointerType !== 'mouse' &&
    facts.canDismiss &&
    !isHorizontal &&
    facts.dy > 0
  ) {
    return 'Dismiss'
  } else {
    return 'Other'
  }
}

// Following the finger
// ---------------------------------

// Travel past an end resists: the further the finger goes, the less the
// strip follows (the curve of iOS's rubber band), never past `width`
export const rubberBand = (travel: number, width: number): number => {
  const distance = Math.abs(travel)
  const resisted =
    (1 - 1 / ((distance * 0.55) / Math.max(1, width) + 1)) * width
  return Math.sign(travel) * resisted
}

// Where the strip is under a finger that travelled `dx`: with it, or
// resisting where there is no item that way
export const followOffset = (
  dx: number,
  width: number,
  canGo: (dir: Dir) => boolean,
): number => (canGo(dirOfTravel(dx)) ? dx : rubberBand(dx, width))

// The release
// ---------------------------------

// Only the moves of this last stretch of a swipe tell how fast it ended
export const FLICK_WINDOW_MS = 100

// The speed (px/ms, along x) of a swipe at its release: the faster of its
// last `FLICK_WINDOW_MS` and its average from the press, as a finger that
// starts gently and ends fast is a flick. `samples` oldest first, the
// press first.
export const releaseVelocity = (samples: ReadonlyArray<TimedPoint>): number => {
  const first = samples[0]
  const last = samples[samples.length - 1]
  if (first === undefined || last === undefined || last.time <= first.time) {
    return 0
  } else {
    const recent = samples.filter(
      (sample) => sample.time >= last.time - FLICK_WINDOW_MS,
    )
    const from = recent[0] ?? first
    const average = (last.x - first.x) / (last.time - first.time)
    const ending =
      last.time > from.time ? (last.x - from.x) / (last.time - from.time) : 0
    return Math.abs(ending) > Math.abs(average) ? ending : average
  }
}

// The same along y: the speed of a swipe down at its release
export const releaseVelocityY = (samples: ReadonlyArray<TimedPoint>): number =>
  releaseVelocity(samples.map((s) => ({ x: s.y, y: s.x, time: s.time })))

// Keeps the moves a release reads: the press, and the moves of the last
// two `FLICK_WINDOW_MS` (twice the window of `releaseVelocity`, so it never
// runs short of moves)
export const addSample = (
  samples: ReadonlyArray<TimedPoint>,
  sample: TimedPoint,
): TimedPoint[] => {
  const [first, ...rest] = samples
  if (first === undefined) {
    return [sample]
  } else {
    return [
      first,
      ...rest.filter((s) => s.time >= sample.time - FLICK_WINDOW_MS * 2),
      sample,
    ]
  }
}

// Where a released swipe goes: on to the item it moved toward when it went
// `turnShare` of the width or ended in a flick that way, and there is an
// item there; otherwise back
export const decideRelease = (
  release: { dx: number; velocity: number; width: number },
  config: SwipeConfig,
  canGo: (dir: Dir) => boolean,
): O.Option<Dir> => {
  const dir = dirOfTravel(release.dx)
  const isFar = Math.abs(release.dx) >= release.width * config.turnShare
  const isFlick =
    Math.abs(release.velocity) >= config.flickSpeed &&
    Math.sign(release.velocity) === Math.sign(release.dx)
  return release.dx !== 0 && (isFar || isFlick) && canGo(dir)
    ? O.some(dir)
    : O.none
}

// Swipe down
// ---------------------------------

// Whether a swipe down let go dismisses: it went `turnShare` of the height,
// or ended in a downward flick
export const isDismiss = (
  release: { dy: number; velocity: number; height: number },
  config: SwipeConfig,
): boolean =>
  release.dy > 0 &&
  (release.dy >= release.height * config.turnShare ||
    release.velocity >= config.flickSpeed)

// Where the item is under a finger dragging it down: with it, and resisting
// upward
export const dismissOffset = (dy: number, height: number): number =>
  dy >= 0 ? dy : rubberBand(dy, height) / 4

// How the item looks as it goes down: a little smaller, the backdrop fading
export const dismissLook = (
  dy: number,
  height: number,
): { scale: number; backdropOpacity: number } => {
  const share = Math.max(0, dy) / Math.max(1, height)
  return {
    scale: 1 - Math.min(0.2, share * 0.4),
    backdropOpacity: 1 - Math.min(0.85, share * 1.5),
  }
}

// Taps
// ---------------------------------

// The most a second tap may land away from the first to be a double tap
export const DOUBLE_TAP_SLOP_PX = 40

export const isDoubleTap = (
  first: { at: Point; time: number },
  second: { at: Point; time: number },
  doubleTapMs: number,
): boolean =>
  second.time - first.time <= doubleTapMs &&
  Math.hypot(second.at.x - first.at.x, second.at.y - first.at.y) <=
    DOUBLE_TAP_SLOP_PX

// Wheel
// ---------------------------------

// A wheel delta in px: `deltaMode` 1 counts lines (Firefox), 2 pages
export const wheelPx = (delta: number, mode: number, page: number): number =>
  mode === 1 ? delta * 16 : mode === 2 ? delta * page : delta
