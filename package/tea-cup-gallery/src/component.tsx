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
import { cn } from '@rinn7e/tea-cup-prelude'
import * as O from 'fp-ts/Option'
import { pipe } from 'fp-ts/function'
import {
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type TransitionEvent as ReactTransitionEvent,
  type RefObject,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react'
import { createPortal } from 'react-dom'
import { type Dispatcher } from 'tea-cup-fp'

import { keepFocusInGallery, restoreFocus } from './effect'
import './gallery.css'
import {
  type TimedPoint,
  addSample,
  decidePress,
  dismissLook,
  dismissOffset,
  followOffset,
  releaseVelocity,
  releaseVelocityY,
  wheelPx,
} from './gesture'
import {
  BackdropMemo,
  CarouselMemo,
  CounterMemo,
  FullscreenControlsMemo,
  SlideButtonMemo,
  StageSlotMemo,
  TitleBarMemo,
} from './part'
import {
  type TrackpadAction,
  type TrackpadDecision,
  type TrackpadState,
  endTrackpad,
  foldTrackpad,
  idleTrackpad,
} from './trackpad'
import {
  type Dir,
  type Entry,
  type Geometry,
  type Model,
  type Msg,
  type Point,
  type Portal,
  type Props,
  type Shown,
  type Slot,
  type Stage,
  type TapTarget,
  type Zoom,
  ZoomEq,
  getModelEq,
} from './type'
import {
  allEntries,
  canGo,
  countOf,
  indexOf,
  linkCaptionOf,
  neighbourOf,
  rootDomId,
  stripDomId,
  targetEntries,
} from './util'
import {
  clampZoom,
  isAtEdge,
  isZoomed,
  noZoom,
  panBy,
  pinchZoom,
  zoomAround,
  zoomTransform,
} from './zoom'

// Note [Following the finger]
// ~~~~~~~~~~~~~~~~~~~~~~~~~~~
// A swipe, a pan, a pinch and a wheel move things on every pointer or
// wheel event. A message per move would run `update` and render the
// owner's whole app 60 to 120 times a second (the drawer measured 18 to
// 35 ms per move in a heavy app). So, as in tea-cup-drawer, the view
// follows them itself:
//
// - the model knows the phase (`Stage.Dragging`; the zoom it commits) and
//   gets one message when a gesture starts and one when it ends, with the
//   facts `update` decides from (`SwipeReleased { dx, velocity, width }`,
//   `ZoomCommitted { zoom }`);
// - in between, the listeners below write the live position on the
//   elements as CSS custom properties (`--gallery-drag` on the strip,
//   `--gallery-live-zoom` on the zoom layer) with `data-live`, which the
//   model's own style never sets, so a render in the middle of a gesture
//   keeps them;
// - once the model took the end of the gesture (a new stage, a new zoom),
//   a layout effect removes them in the same commit, before the paint: the
//   CSS transition then runs from where the finger left the element to
//   where the model puts it.
//
// The press state (where it started, its last moves) lives in a ref of
// the listeners: it is the gesture's, not the gallery's, and is gone when
// the finger lifts.

const renderInPortal = (portal: Portal, node: ReactNode): ReactNode => {
  switch (portal._tag) {
    case 'Body':
      return createPortal(node, document.body)
    case 'Inline':
      return node
    case 'Container': {
      const container = portal.get()
      if (container === null) {
        return null
      } else {
        return createPortal(node, container)
      }
    }
  }
}

// Where the strip rests in the model
const stripBase = (stage: Stage): string =>
  stage._tag === 'Sliding' ? (stage.dir === 'Next' ? '-100%' : '100%') : '0%'

const stripMotion = (stage: Stage): 'none' | 'animate' =>
  stage._tag === 'Dragging' || (stage._tag === 'Resting' && !stage.animate)
    ? 'none'
    : 'animate'

// The gestures
// ---------------------------------

type Track =
  | { _tag: 'Idle' }
  // Down, not past the slop yet
  | {
      _tag: 'Pressed'
      id: number
      pointerType: string
      start: TimedPoint
      samples: TimedPoint[]
      // What a tap there is (`none`: no tap, e.g. on a video)
      tap: O.Option<TapTarget>
      isOnZoomed: boolean
      // A swipe down may dismiss from here (`PressFacts.canDismiss`)
      canDismiss: boolean
    }
  // Dragging the current item down to dismiss it
  | {
      _tag: 'Dismissing'
      id: number
      start: TimedPoint
      samples: TimedPoint[]
      height: number
    }
  | {
      _tag: 'Swiping'
      id: number
      start: TimedPoint
      samples: TimedPoint[]
      width: number
    }
  | {
      _tag: 'Panning'
      id: number
      // The item the pan started on (Note [Zoom gestures and items])
      itemId: string
      start: Point
      base: Zoom
      geometry: Geometry
      live: Zoom
    }
  | {
      _tag: 'Pinching'
      ids: [number, number]
      itemId: string
      start: { middle: Point; spread: number }
      base: Zoom
      geometry: Geometry
      live: Zoom
    }
  // Left to the content (a scroll, the end of a pinch): wait for the
  // pointers to lift
  | { _tag: 'Ignored' }

// Height of the native media controls at the bottom of a video or audio:
// a drag that starts there is a seek, not a swipe
const MEDIA_CONTROLS_PX = 48

// Note [The click of a tap beside the item]
// ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
// A tap beside the item acts on its `pointerup` (it closes the gallery, or
// leaves the fullscreen), before the browser sends the `click` of that tap.
// On a touch screen the browser finds the target of that click again at the
// point of the tap, and with the gallery closed it is what was behind it: a
// button of the page under the backdrop would be pressed too. So the click
// of such a tap is swallowed, wherever it lands: the first click close to
// the tap within a moment of it, heard on the window before anything else.
const TAP_CLICK_MS = 700
const TAP_CLICK_SLOP_PX = 30

const swallowClickOf = (at: Point): void => {
  const swallow = (e: MouseEvent) => {
    if (
      Math.abs(e.clientX - at.x) <= TAP_CLICK_SLOP_PX &&
      Math.abs(e.clientY - at.y) <= TAP_CLICK_SLOP_PX
    ) {
      e.preventDefault()
      e.stopPropagation()
      stop()
    } else {
      // Another click: it is the user's
    }
  }
  const stop = () => {
    window.removeEventListener('click', swallow, { capture: true })
    clearTimeout(timer)
  }
  window.addEventListener('click', swallow, { capture: true })
  const timer = setTimeout(stop, TAP_CLICK_MS)
}

const shownOf = <Item,>(model: Model<Item>): O.Option<Shown<Item>> =>
  model.gallery._tag === 'Open' ? O.some(model.gallery.shown) : O.none

const useGestures = <Item,>(
  root: RefObject<HTMLDivElement | null>,
  latest: RefObject<Model<Item>>,
  latestDispatch: RefObject<Dispatcher<Msg<Item>>>,
  isOpen: boolean,
): void => {
  // Attached once per open: the model and the dispatch are read through
  // refs, so a render never drops a gesture under way
  useLayoutEffect(() => {
    const element = root.current
    const dispatch = (msg: Msg<Item>) => latestDispatch.current(msg)
    if (!isOpen || element === null) {
      return undefined
    } else {
      const stage = (): HTMLElement | null =>
        element.querySelector<HTMLElement>('[data-gallery-stage]')
      const strip = (): HTMLElement | null =>
        document.getElementById(stripDomId(latest.current.config.id))
      const zoomLayer = (): HTMLElement | null =>
        element.querySelector<HTMLElement>(
          '[data-gallery-zoom-layer="Current"]',
        )

      // Where the current slot's center is, and what it zooms
      const measure = (): O.Option<{ center: Point; geometry: Geometry }> => {
        const layer = zoomLayer()
        const content = layer?.querySelector<HTMLElement>(
          '[data-gallery-zoom-content]',
        )
        const slot = layer?.closest<HTMLElement>('[data-gallery-slot]')
        if (
          layer === null ||
          layer === undefined ||
          content === null ||
          content === undefined ||
          slot === null ||
          slot === undefined
        ) {
          return O.none
        } else {
          const rect = slot.getBoundingClientRect()
          return O.some({
            center: {
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2,
            },
            geometry: {
              viewport: {
                width: layer.offsetWidth,
                height: layer.offsetHeight,
              },
              content: {
                width: content.offsetWidth,
                height: content.offsetHeight,
              },
            },
          })
        }
      }

      const canGoNow = (dir: Dir): boolean =>
        pipe(
          shownOf(latest.current),
          O.exists((shown) =>
            canGo(shown.entries, dir, latest.current.config.wrapAround),
          ),
        )

      const writeDrag = (dx: number, width: number) => {
        const target = strip()
        if (target !== null) {
          target.dataset.live = ''
          target.style.setProperty(
            '--gallery-drag',
            `${followOffset(dx, width, canGoNow)}px`,
          )
        } else {
          // Closed meanwhile
        }
      }

      // Note [Zoom gestures and items]
      // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
      // A zoom gesture (a pan, a pinch, a wheel zoom or pan) can outlive
      // its item: a step during a trackpad's momentum, a pinch that starts
      // while the strip slides. So each one carries the id of the item it
      // started on, and once that item is no longer the current one it
      // neither writes on the new item's layer nor commits its zoom there.
      const currentItemId = (): O.Option<string> =>
        pipe(
          shownOf(latest.current),
          O.map((shown) =>
            latest.current.config.item.id(shown.entries.current.item),
          ),
        )

      const isStillCurrent = (itemId: string): boolean =>
        O.exists((id: string) => id === itemId)(currentItemId())

      const writeZoom = (zoom: Zoom, itemId: string) => {
        const layer = zoomLayer()
        if (!isStillCurrent(itemId)) {
          clearLiveZoom()
        } else if (layer !== null) {
          layer.dataset.live = ''
          layer.style.setProperty('--gallery-live-zoom', zoomTransform(zoom))
        } else {
          // The item changed meanwhile
        }
      }

      // The current item under a finger dragging it down, and the backdrop
      // fading with the distance
      const writeDismiss = (dy: number, height: number) => {
        const layer = element.querySelector<HTMLElement>(
          '[data-gallery-slot="Current"] > [data-gallery-dismiss-layer]',
        )
        const backdrop = element.querySelector<HTMLElement>(
          '[data-gallery-backdrop-layer]',
        )
        const offset = dismissOffset(dy, height)
        const look = dismissLook(offset, height)
        if (layer !== null) {
          layer.dataset.live = ''
          layer.style.setProperty('--gallery-dismiss-y', `${offset}px`)
          layer.style.setProperty('--gallery-dismiss-scale', `${look.scale}`)
        } else {
          // The item changed meanwhile
        }
        if (backdrop !== null) {
          backdrop.dataset.live = ''
          backdrop.style.setProperty(
            '--gallery-backdrop-opacity',
            `${look.backdropOpacity}`,
          )
        } else {
          // No backdrop
        }
      }

      // Whether a swipe down may dismiss from this press: on, not locked,
      // not on a zoomed item, not in a scroller scrolled away from its top
      // (that drag scrolls)
      const canDismissFrom = (
        target: Element,
        isOnZoomed: boolean,
      ): boolean => {
        const shown = shownOf(latest.current)
        const slot = target.closest('[data-gallery-slot="Current"]')
        let current: Element | null = target
        let isScrolled = false
        while (current !== null && current !== slot) {
          isScrolled ||=
            current.scrollTop > 0 && current.scrollHeight > current.clientHeight
          current = current.parentElement
        }
        return (
          latest.current.config.swipeDownToDismiss &&
          O.exists((s: Shown<Item>) => !s.isSwipeLocked)(shown) &&
          slot !== null &&
          !isOnZoomed &&
          !isScrolled
        )
      }

      // On every layer: a gesture that outlived its item left it on the
      // layer of that item, now a side slot
      const clearLiveZoom = () => {
        element
          .querySelectorAll<HTMLElement>('[data-gallery-zoom-layer][data-live]')
          .forEach((layer) => {
            delete layer.dataset.live
            layer.style.removeProperty('--gallery-live-zoom')
          })
      }

      // Ends a pinch, a pan or a wheel zoom at `zoom`, within its limits.
      // The model takes it (and the layout effect then clears the live
      // value), unless it already has it.
      const commitZoom = (zoom: Zoom, geometry: Geometry, itemId: string) => {
        const clamped = clampZoom(zoom, geometry, latest.current.config.zoom)
        const current = pipe(
          shownOf(latest.current),
          O.map((shown) => shown.zoom),
          O.getOrElse(() => noZoom),
        )
        if (!isStillCurrent(itemId) || ZoomEq.equals(clamped, current)) {
          clearLiveZoom()
        } else {
          dispatch({ _tag: 'ZoomCommitted', zoom: clamped })
        }
      }

      const currentZoom = (): Zoom =>
        pipe(
          shownOf(latest.current),
          O.map((shown) => shown.zoom),
          O.getOrElse(() => noZoom),
        )

      // Pointers
      // -------------------------------

      let track: Track = { _tag: 'Idle' }
      const pointers = new Map<number, Point>()

      const releaseSwipe = (
        swipe: Extract<Track, { _tag: 'Swiping' }>,
        at: TimedPoint,
      ) => {
        const samples = addSample(swipe.samples, at)
        dispatch({
          _tag: 'SwipeReleased',
          dx: at.x - swipe.start.x,
          velocity: releaseVelocity(samples),
          width: swipe.width,
        })
      }

      // Whether the model took the start of the gesture the view follows.
      // It refuses one while another holds the stage (a trackpad swipe
      // under way): the view then clears what it wrote itself, as no stage
      // change will.
      const isTaken = (tag: 'Dragging' | 'Dismissing'): boolean =>
        O.exists((shown: Shown<Item>) => shown.stage._tag === tag)(
          shownOf(latest.current),
        )

      const clearLiveDrag = () => {
        const target = strip()
        if (target !== null) {
          delete target.dataset.live
          target.style.removeProperty('--gallery-drag')
        } else {
          // Closed meanwhile
        }
      }

      const clearLiveDismiss = () => {
        element
          .querySelectorAll<HTMLElement>(
            '[data-gallery-dismiss-layer], [data-gallery-backdrop-layer]',
          )
          .forEach((layer) => {
            delete layer.dataset.live
            layer.style.removeProperty('--gallery-dismiss-y')
            layer.style.removeProperty('--gallery-dismiss-scale')
            layer.style.removeProperty('--gallery-backdrop-opacity')
          })
      }

      // Ends a gesture with no release to trust (the browser took it over,
      // or its release never reached the page) where it got to
      const endLostGesture = () => {
        switch (track._tag) {
          case 'Swiping':
            if (isTaken('Dragging')) {
              dispatch({ _tag: 'SwipeCancelled' })
            } else {
              clearLiveDrag()
            }
            break
          case 'Dismissing':
            if (isTaken('Dismissing')) {
              dispatch({ _tag: 'SwipeCancelled' })
            } else {
              clearLiveDismiss()
            }
            break
          case 'Panning':
          case 'Pinching':
            commitZoom(track.live, track.geometry, track.itemId)
            break
          case 'Idle':
          case 'Pressed':
          case 'Ignored':
            break
        }
      }

      // What a press there may turn into
      const tapTargetOf = (target: Element): O.Option<TapTarget> => {
        const media = target.closest<HTMLMediaElement>('video, audio')
        if (media !== null) {
          return O.none
        } else if (
          target.closest(
            '[data-gallery-slot="Current"] [data-gallery-zoom-content]',
          ) !== null
        ) {
          return O.some('Zoomable')
        } else if (target.closest('[data-gallery-content]') !== null) {
          return O.some('Content')
        } else {
          return O.some('Backdrop')
        }
      }

      const onPointerDown = (e: PointerEvent) => {
        const target = e.target instanceof Element ? e.target : null
        const point = { x: e.clientX, y: e.clientY }
        if (
          target === null ||
          target.closest('[data-gallery-stage]') === null
        ) {
          // The title bar, the thumbnails: their own clicks
        } else if (
          track._tag !== 'Idle' &&
          pointers.size > 0 &&
          !pointers.has(e.pointerId)
        ) {
          // Not `isPrimary`: iOS Safari marks a lone touch non-primary
          // after a touch it lost track of (one that started while the
          // page loaded), so a press with no gesture under way is always
          // the first finger. A pointer already down that goes down again
          // lost its release (a mouse let go over a frame, which keeps the
          // `pointerup`): that is a fresh press too.
          pointers.set(e.pointerId, point)
          // A second finger: a pinch of the zoomable item, or nothing
          if (
            (track._tag === 'Pressed' || track._tag === 'Panning') &&
            e.pointerType !== 'mouse' &&
            pointers.size === 2
          ) {
            const ids = Array.from(pointers.keys()) as [number, number]
            const [a, b] = ids.map((id) => pointers.get(id) ?? point)
            pipe(
              measure(),
              O.fold(
                () => {
                  track = { _tag: 'Ignored' }
                },
                ({ center, geometry }) => {
                  const base =
                    track._tag === 'Panning' ? track.live : currentZoom()
                  track = {
                    _tag: 'Pinching',
                    ids,
                    itemId:
                      track._tag === 'Panning'
                        ? track.itemId
                        : pipe(
                            currentItemId(),
                            O.getOrElse(() => ''),
                          ),
                    start: {
                      middle: {
                        x: (a.x + b.x) / 2 - center.x,
                        y: (a.y + b.y) / 2 - center.y,
                      },
                      spread: Math.hypot(a.x - b.x, a.y - b.y),
                    },
                    base,
                    geometry,
                    live: base,
                  }
                },
              ),
            )
          } else if (track._tag === 'Pressed') {
            track = { _tag: 'Ignored' }
          } else {
            // A swipe under way keeps its finger
          }
        } else if (
          (e.pointerType === 'mouse' && e.button !== 0) ||
          target.closest(
            'button, a, input, select, textarea, iframe, [data-gallery-no-gesture]',
          ) !== null
        ) {
          // Its own gestures
        } else {
          const media = target.closest<HTMLMediaElement>('video, audio')
          const isSeek =
            media !== null &&
            media.controls &&
            e.clientY > media.getBoundingClientRect().bottom - MEDIA_CONTROLS_PX
          if (isSeek) {
            // The timeline of the native controls
          } else {
            // A gesture that never ended for us ends here, and its
            // pointers are stale
            endLostGesture()
            pointers.clear()
            pointers.set(e.pointerId, point)
            const isOnZoomed =
              target.closest('[data-gallery-slot="Current"]') !== null &&
              isZoomed(currentZoom()) &&
              zoomLayer() !== null
            if (e.pointerType === 'mouse' && isOnZoomed) {
              // No text selection or image drag under a mouse pan
              e.preventDefault()
            } else {
              // Touch: `touch-action` keeps the page still
            }
            const start = { x: e.clientX, y: e.clientY, time: e.timeStamp }
            track = {
              _tag: 'Pressed',
              id: e.pointerId,
              pointerType: e.pointerType,
              start,
              samples: [start],
              tap: tapTargetOf(target),
              isOnZoomed,
              canDismiss: canDismissFrom(target, isOnZoomed),
            }
          }
        }
      }

      const onPointerMove = (e: PointerEvent) => {
        const at = { x: e.clientX, y: e.clientY, time: e.timeStamp }
        if (pointers.has(e.pointerId)) {
          pointers.set(e.pointerId, { x: at.x, y: at.y })
        } else {
          // Not ours
        }
        const model = latest.current
        switch (track._tag) {
          case 'Idle':
            break
          case 'Pressed': {
            if (e.pointerId !== track.id) {
              break
            } else {
              const pressed = track
              const dx = at.x - pressed.start.x
              const dy = at.y - pressed.start.y
              const kind = decidePress(
                {
                  dx,
                  dy,
                  pointerType: pressed.pointerType,
                  isOnZoomed: pressed.isOnZoomed,
                  isAtEdge: (dir) =>
                    pipe(
                      measure(),
                      O.exists(({ geometry }) =>
                        isAtEdge(currentZoom(), geometry, dir),
                      ),
                    ),
                  isSwipeLocked: pipe(
                    shownOf(model),
                    O.exists(
                      (shown) =>
                        shown.isSwipeLocked || countOf(shown.entries) < 2,
                    ),
                  ),
                  canDismiss: pressed.canDismiss,
                },
                model.config.swipe,
              )
              switch (kind) {
                case 'Undecided':
                  track = {
                    ...pressed,
                    samples: addSample(pressed.samples, at),
                  }
                  break
                case 'Swipe': {
                  const width = stage()?.clientWidth ?? window.innerWidth
                  try {
                    stage()?.setPointerCapture(e.pointerId)
                  } catch {
                    // Lifted meanwhile
                  }
                  dispatch({ _tag: 'SwipeStarted' })
                  track = {
                    _tag: 'Swiping',
                    id: pressed.id,
                    start: pressed.start,
                    samples: addSample(pressed.samples, at),
                    width,
                  }
                  writeDrag(dx, width)
                  break
                }
                case 'Dismiss': {
                  const height = stage()?.clientHeight ?? window.innerHeight
                  dispatch({ _tag: 'DismissStarted' })
                  track = {
                    _tag: 'Dismissing',
                    id: pressed.id,
                    start: pressed.start,
                    samples: addSample(pressed.samples, at),
                    height,
                  }
                  writeDismiss(dy, height)
                  break
                }
                case 'Pan':
                  track = pipe(
                    measure(),
                    O.fold(
                      (): Track => ({ _tag: 'Ignored' }),
                      ({ geometry }): Track => ({
                        _tag: 'Panning',
                        id: pressed.id,
                        itemId: pipe(
                          currentItemId(),
                          O.getOrElse(() => ''),
                        ),
                        start: { x: at.x, y: at.y },
                        base: currentZoom(),
                        geometry,
                        live: currentZoom(),
                      }),
                    ),
                  )
                  break
                case 'Other':
                  track = { _tag: 'Ignored' }
                  break
              }
              break
            }
          }
          case 'Swiping':
            if (e.pointerId === track.id) {
              track = { ...track, samples: addSample(track.samples, at) }
              writeDrag(at.x - track.start.x, track.width)
            } else {
              // Another finger
            }
            break
          case 'Dismissing':
            if (e.pointerId === track.id) {
              track = { ...track, samples: addSample(track.samples, at) }
              writeDismiss(at.y - track.start.y, track.height)
            } else {
              // Another finger
            }
            break
          case 'Panning':
            if (e.pointerId === track.id) {
              const live = clampZoom(
                panBy(track.base, at.x - track.start.x, at.y - track.start.y),
                track.geometry,
                model.config.zoom,
              )
              track = { ...track, live }
              writeZoom(live, track.itemId)
            } else {
              // Another finger
            }
            break
          case 'Pinching': {
            const [a, b] = track.ids.map((id) => pointers.get(id))
            const center = measure()
            if (a !== undefined && b !== undefined && O.isSome(center)) {
              const c = center.value.center
              const live = pinchZoom(
                track.base,
                track.start,
                {
                  middle: {
                    x: (a.x + b.x) / 2 - c.x,
                    y: (a.y + b.y) / 2 - c.y,
                  },
                  spread: Math.hypot(a.x - b.x, a.y - b.y),
                },
                model.config.zoom,
              )
              track = { ...track, live }
              writeZoom(live, track.itemId)
            } else {
              // A finger is gone
            }
            break
          }
          case 'Ignored':
            break
        }
      }

      const onPointerUp = (e: PointerEvent) => {
        const at = { x: e.clientX, y: e.clientY, time: e.timeStamp }
        pointers.delete(e.pointerId)
        switch (track._tag) {
          case 'Idle':
          case 'Ignored':
            if (pointers.size === 0) {
              track = { _tag: 'Idle' }
            } else {
              // Fingers still down
            }
            break
          case 'Pressed': {
            const pressed = track
            track = { _tag: 'Idle' }
            if (e.pointerId === pressed.id && O.isSome(pressed.tap)) {
              const measured = measure()
              const center = pipe(
                measured,
                O.map(({ center }) => center),
                O.getOrElse((): Point => {
                  const rect = stage()?.getBoundingClientRect()
                  return rect === undefined
                    ? { x: 0, y: 0 }
                    : {
                        x: rect.left + rect.width / 2,
                        y: rect.top + rect.height / 2,
                      }
                }),
              )
              if (pressed.tap.value === 'Backdrop') {
                // Note [The click of a tap beside the item]
                swallowClickOf(at)
              } else {
                // The gallery stays: its click lands on it
              }
              dispatch({
                _tag: 'Tapped',
                target: pressed.tap.value,
                at: { x: at.x - center.x, y: at.y - center.y },
                time: at.time,
                geometry:
                  pressed.tap.value === 'Zoomable'
                    ? pipe(
                        measured,
                        O.map(({ geometry }) => geometry),
                      )
                    : O.none,
              })
            } else {
              // No tap there (a video's own)
            }
            break
          }
          case 'Swiping':
            if (e.pointerId === track.id) {
              if (isTaken('Dragging')) {
                releaseSwipe(track, at)
              } else {
                clearLiveDrag()
              }
              track = { _tag: 'Idle' }
            } else {
              // Another finger
            }
            break
          case 'Dismissing':
            if (e.pointerId === track.id) {
              if (isTaken('Dismissing')) {
                const samples = addSample(track.samples, at)
                dispatch({
                  _tag: 'DismissReleased',
                  dy: at.y - track.start.y,
                  velocity: releaseVelocityY(samples),
                  height: track.height,
                })
              } else {
                clearLiveDismiss()
              }
              track = { _tag: 'Idle' }
            } else {
              // Another finger
            }
            break
          case 'Panning':
            if (e.pointerId === track.id) {
              commitZoom(track.live, track.geometry, track.itemId)
              track = { _tag: 'Idle' }
            } else {
              // Another finger
            }
            break
          case 'Pinching':
            commitZoom(track.live, track.geometry, track.itemId)
            track = pointers.size === 0 ? { _tag: 'Idle' } : { _tag: 'Ignored' }
            break
        }
      }

      // The browser took the gesture over, or a menu opened: no release
      // position to trust
      const onPointerCancel = (e: PointerEvent) => {
        pointers.delete(e.pointerId)
        endLostGesture()
        track = pointers.size === 0 ? { _tag: 'Idle' } : { _tag: 'Ignored' }
      }

      // Wheel and trackpad
      // -------------------------------

      // Note [Trackpad swipes] in `trackpad.ts`. A zoom gesture's live
      // zoom is the view's own, like a pinch's.
      let trackpad: TrackpadState = idleTrackpad
      let wheelZoom: O.Option<{
        live: Zoom
        geometry: Geometry
        itemId: string
      }> = O.none
      let wheelWidth = 0
      let endTimer = 0

      const runActions = (actions: TrackpadAction[]) => {
        actions.forEach((action) => {
          switch (action._tag) {
            case 'Start':
              dispatch({ _tag: 'SwipeStarted' })
              break
            case 'Move':
              writeDrag(action.travel, wheelWidth)
              break
            case 'Release':
              dispatch({
                _tag: 'SwipeReleased',
                dx: action.travel,
                velocity: action.velocity,
                width: wheelWidth,
              })
              break
            case 'Step':
              dispatch({ _tag: 'Go', dir: action.dir })
              break
            case 'EndZoom':
              if (O.isSome(wheelZoom)) {
                commitZoom(
                  wheelZoom.value.live,
                  wheelZoom.value.geometry,
                  wheelZoom.value.itemId,
                )
              } else {
                // Nothing zoomed
              }
              wheelZoom = O.none
              break
          }
        })
      }

      // No event for the gesture's timeout: it ended
      const endWheel = () => {
        const ended = endTrackpad(trackpad)
        trackpad = ended.state
        runActions(ended.actions)
      }

      // An element between the target and the stage that scrolls across
      // this way takes the wheel
      const scrollsAcross = (target: Element | null, dx: number): boolean => {
        const canScroll = (element: Element): boolean => {
          const style = getComputedStyle(element)
          return (
            element.scrollWidth > element.clientWidth &&
            (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
            (dx > 0
              ? element.scrollLeft + element.clientWidth <
                element.scrollWidth - 1
              : element.scrollLeft > 0)
          )
        }
        const from = (element: Element | null): boolean =>
          element !== null &&
          element !== stage() &&
          (canScroll(element) || from(element.parentElement))
        return from(target)
      }

      const onWheel = (e: WheelEvent) => {
        const target = e.target instanceof Element ? e.target : null
        const model = latest.current
        const shown = shownOf(model)
        if (
          target === null ||
          target.closest('[data-gallery-stage]') === null ||
          O.isNone(shown) ||
          track._tag !== 'Idle'
        ) {
          // The title bar, the thumbnails, or a finger is down
          return
        } else {
          const page = stage()?.clientWidth ?? window.innerWidth
          const dx = wheelPx(e.deltaX, e.deltaMode, page)
          const dy = wheelPx(e.deltaY, e.deltaMode, page)
          const momentum: unknown = Reflect.get(e, 'momentum')
          const measured = measure()
          const isOnZoomable =
            O.isSome(measured) &&
            target.closest('[data-gallery-slot="Current"]') !== null
          // A gesture is one thing from its first event: a zoom (a pinch of
          // the trackpad, ctrl + wheel) or a pan of a zoomed picture, a
          // swipe across, or a scroll left to the content
          const decide = (isHorizontal: boolean): TrackpadDecision => {
            if ((e.ctrlKey || isZoomed(shown.value.zoom)) && isOnZoomable) {
              return 'Zoom'
            } else if (
              isHorizontal &&
              !e.ctrlKey &&
              !shown.value.isSwipeLocked &&
              countOf(shown.value.entries) > 1 &&
              !scrollsAcross(target, dx)
            ) {
              wheelWidth = page
              return 'Swipe'
            } else {
              return 'Ignore'
            }
          }
          const step = foldTrackpad(
            trackpad,
            {
              dx,
              dy,
              time: e.timeStamp,
              momentum:
                typeof momentum === 'boolean' ? O.some(momentum) : O.none,
            },
            model.config.trackpadSwipe,
            decide,
          )
          trackpad = step.state
          if (step.preventDefault) {
            e.preventDefault()
          } else {
            // Left to the content and the browser
          }
          // The gesture before ends first, then this one starts
          runActions(step.actions)
          if (
            step.isNewGesture &&
            step.state.mode === 'Zoom' &&
            O.isSome(measured)
          ) {
            wheelZoom = O.some({
              live: shown.value.zoom,
              geometry: measured.value.geometry,
              itemId: latest.current.config.item.id(
                shown.value.entries.current.item,
              ),
            })
          } else {
            // Not a new zoom
          }
          if (step.state.mode === 'Zoom' && O.isSome(wheelZoom)) {
            const { live: base, geometry, itemId } = wheelZoom.value
            const next = e.ctrlKey
              ? pipe(
                  measured,
                  O.map(({ center }) =>
                    zoomAround(
                      base,
                      Math.min(
                        model.config.zoom.maxScale,
                        Math.max(1, base.scale * Math.exp(-dy * 0.01)),
                      ),
                      { x: e.clientX - center.x, y: e.clientY - center.y },
                    ),
                  ),
                  O.getOrElse(() => base),
                )
              : panBy(base, -dx, -dy)
            const live = clampZoom(next, geometry, model.config.zoom)
            wheelZoom = O.some({ live, geometry, itemId })
            writeZoom(live, itemId)
          } else {
            // Not zooming
          }
          window.clearTimeout(endTimer)
          endTimer = window.setTimeout(
            endWheel,
            pipe(
              step.state.fold,
              O.map((fold) => fold.endTimeoutMs),
              O.getOrElse(() => 400),
            ),
          )
        }
      }

      // Over a text, which scrolls up and down by itself (`touch-action:
      // pan-y`), a finger moving down from its top would start the browser's
      // scroll (its bounce) and cancel the pointer: a touch that may dismiss
      // keeps it (a cancelable `touchmove`, before the scroll starts)
      const onTouchMove = (e: TouchEvent) => {
        const touch = e.touches[0]
        if (track._tag === 'Dismissing') {
          e.preventDefault()
        } else if (
          track._tag === 'Pressed' &&
          track.canDismiss &&
          e.touches.length === 1 &&
          touch !== undefined &&
          touch.clientY - track.start.y > 0 &&
          touch.clientY - track.start.y >=
            Math.abs(touch.clientX - track.start.x)
        ) {
          e.preventDefault()
        } else {
          // A scroll, a swipe across, a pinch
        }
      }

      element.addEventListener('pointerdown', onPointerDown, { capture: true })
      element.addEventListener('touchmove', onTouchMove, { passive: false })
      // In the capture phase: the native controls of a video on a phone
      // stop the events of a finger at the video, before they bubble
      window.addEventListener('pointermove', onPointerMove, { capture: true })
      window.addEventListener('pointerup', onPointerUp, { capture: true })
      window.addEventListener('pointercancel', onPointerCancel, {
        capture: true,
      })
      element.addEventListener('wheel', onWheel, {
        capture: true,
        passive: false,
      })
      return () => {
        window.clearTimeout(endTimer)
        element.removeEventListener('pointerdown', onPointerDown, {
          capture: true,
        })
        window.removeEventListener('pointermove', onPointerMove, {
          capture: true,
        })
        window.removeEventListener('pointerup', onPointerUp, { capture: true })
        window.removeEventListener('pointercancel', onPointerCancel, {
          capture: true,
        })
        element.removeEventListener('wheel', onWheel, { capture: true })
        element.removeEventListener('touchmove', onTouchMove)
      }
    }
  }, [isOpen])
}

// The view
// ---------------------------------

export const GalleryComponent = <Item,>({
  model,
  dispatch,
  className,
}: Props<Item>) => {
  const root = useRef<HTMLDivElement | null>(null)
  const latest = useRef(model)
  latest.current = model
  const latestDispatch = useRef(dispatch)
  latestDispatch.current = dispatch
  // The `dispatch` given to the parts: it never changes, so they never
  // compare it, and it always reaches the owner's latest (Note [Memoized
  // parts] in `part.tsx`)
  const stableDispatch = useCallback(
    (msg: Msg<Item>) => latestDispatch.current(msg),
    [],
  )
  const onStripTransitionEnd = useCallback(
    (e: ReactTransitionEvent<HTMLDivElement>) => {
      if (
        e.target === e.currentTarget &&
        e.propertyName === 'transform' &&
        latest.current.gallery._tag === 'Open' &&
        latest.current.gallery.shown.stage._tag === 'Sliding'
      ) {
        latestDispatch.current({ _tag: 'SlideEnd' })
      } else {
        // A spring back, or a child's transition
      }
    },
    [],
  )
  const config = model.config
  const shown = model.gallery._tag === 'Open' ? model.gallery.shown : null
  useGestures(root, latest, latestDispatch, shown !== null)

  // The end of a swipe reached the model: the strip leaves the finger's
  // place for the model's, with its transition (Note [Following the
  // finger])
  const stage = shown?.stage
  const stageKey =
    stage === undefined
      ? 'Closed'
      : `${stage._tag}:${stage._tag === 'Sliding' ? stage.seq : ''}`
  useLayoutEffect(() => {
    const strip = document.getElementById(stripDomId(config.id))
    if (strip !== null && stage?._tag !== 'Dragging') {
      delete strip.dataset.live
      strip.style.removeProperty('--gallery-drag')
    } else {
      // Under a finger
    }
    // Likewise for a swipe down that sprang back
    if (stage?._tag !== 'Dismissing') {
      root.current
        ?.querySelectorAll<HTMLElement>(
          '[data-gallery-dismiss-layer], [data-gallery-backdrop-layer]',
        )
        .forEach((layer) => {
          delete layer.dataset.live
          layer.style.removeProperty('--gallery-dismiss-y')
          layer.style.removeProperty('--gallery-dismiss-scale')
          layer.style.removeProperty('--gallery-backdrop-opacity')
        })
    } else {
      // Under a finger
    }
  }, [stageKey, config.id])

  // The page behind doesn't scroll while the gallery shows (a wheel over
  // the picture, a scroll chained from a text). Counted, for two galleries.
  const isShown = shown !== null
  useLayoutEffect(() => {
    if (isShown) {
      const html = document.documentElement
      const count = Number(html.dataset.galleryOpen ?? '0') + 1
      html.dataset.galleryOpen = String(count)
      return () => {
        const left = Number(html.dataset.galleryOpen ?? '1') - 1
        if (left > 0) {
          html.dataset.galleryOpen = String(left)
        } else {
          delete html.dataset.galleryOpen
        }
      }
    } else {
      return undefined
    }
  }, [isShown])

  // The focus is given back once this view stops showing the gallery,
  // whatever ends it: a `Close`, an owner replacing the model with a closed
  // one, or the view being removed while open (as the drawer does)
  const wasShown = useRef(false)
  useEffect(() => {
    if (wasShown.current && !isShown) {
      restoreFocus(config.id)
    } else {
      // Opened, or still the same
    }
    wasShown.current = isShown
  }, [isShown, config.id])
  // Removed while open. It waits a microtask: React's StrictMode runs the
  // cleanup and the effect again right away on mount, which is not a removal
  const isMounted = useRef(false)
  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
      queueMicrotask(() => {
        if (!isMounted.current && latest.current.gallery._tag === 'Open') {
          restoreFocus(latest.current.config.id)
        } else {
          // Mounted again (StrictMode), or closed before
        }
      })
    }
  }, [])

  // Entering or leaving the fullscreen removes the title bar or the
  // controls, and a focused button goes with them; app controls may also
  // turn `inert` when they hide
  const isFullscreen = shown?.fullscreen._tag === 'On'
  const areControlsShown =
    shown?.fullscreen._tag === 'On' &&
    shown.fullscreen.controls._tag === 'Shown'
  useEffect(() => {
    if (isShown) {
      keepFocusInGallery(config.id)
    } else {
      // Nothing to keep it in
    }
  }, [isFullscreen, areControlsShown, isShown, config.id])

  // Likewise for the zoom
  const zoom = shown?.zoom ?? noZoom
  const currentId =
    shown === null ? '' : config.item.id(shown.entries.current.item)
  useLayoutEffect(() => {
    // Every layer: after a step, the live zoom of a gesture on the item
    // before is on what is now a side slot
    root.current
      ?.querySelectorAll<HTMLElement>('[data-gallery-zoom-layer][data-live]')
      .forEach((layer) => {
        delete layer.dataset.live
        layer.style.removeProperty('--gallery-live-zoom')
      })
  }, [zoom.scale, zoom.x, zoom.y, currentId])

  if (shown === null) {
    return null
  } else {
    const entries = shown.entries
    const target = targetEntries(config, shown)
    const count = countOf(entries)
    const index = indexOf(target)
    const controlsShown =
      shown.fullscreen._tag === 'On' &&
      shown.fullscreen.controls._tag === 'Shown'
    const titleItem = target.current.item
    const targetId = config.item.id(titleItem)
    const slots: [Slot, O.Option<Entry<Item>>][] = [
      ['Prev', neighbourOf(entries, 'Prev', config.wrapAround)],
      ['Current', O.some(entries.current)],
      ['Next', neighbourOf(entries, 'Next', config.wrapAround)],
    ]
    const slotIds = slots.map(([, entry]) =>
      pipe(
        entry,
        O.map((e) => config.item.id(e.item)),
        O.toUndefined,
      ),
    )

    return renderInPortal(
      config.portal,
      <div
        ref={root}
        id={rootDomId(config.id)}
        role='dialog'
        aria-modal='true'
        aria-label={config.label}
        tabIndex={-1}
        data-gallery=''
        data-current={targetId}
        data-stage={shown.stage._tag}
        data-zoomed={isZoomed(shown.zoom) ? 'true' : 'false'}
        data-fullscreen={
          shown.fullscreen._tag === 'Off'
            ? 'Off'
            : shown.fullscreen.native
              ? 'Native'
              : 'Css'
        }
        style={{ '--gallery-slide-ms': `${config.slideMs}ms` } as CSSProperties}
        className={cn(
          'fixed inset-x-0 top-0 z-[1000] flex h-dvh w-full flex-col overflow-hidden text-white outline-none',
          className,
        )}
      >
        <div
          data-gallery-backdrop-layer=''
          className='gallery-backdrop-layer absolute inset-0'
        >
          <BackdropMemo isFullscreen={isFullscreen} config={config} />
        </div>
        {!isFullscreen && (
          <TitleBarMemo
            item={titleItem}
            index={index}
            count={count}
            config={config}
            dispatch={stableDispatch}
          />
        )}
        <div
          data-gallery-stage=''
          className='relative min-h-0 flex-1 touch-none overflow-hidden select-none'
        >
          <div
            id={stripDomId(config.id)}
            data-gallery-strip=''
            data-motion={stripMotion(shown.stage)}
            style={
              {
                '--gallery-strip-base': stripBase(shown.stage),
              } as CSSProperties
            }
            className='gallery-strip absolute inset-0'
            onTransitionEnd={onStripTransitionEnd}
          >
            {slots.map(([slot, entry], i) => {
              const id = slotIds[i]
              // Keyed by the item, so a step moves a slot to its new place
              // instead of mounting it again (a playing video keeps
              // playing). An item in two slots (two items wrapping around)
              // keeps its plain key in the slot it comes in from (the
              // `Next` one at rest), and the other copy is keyed by its
              // place too.
              const isTwice =
                id !== undefined &&
                slotIds.filter((other) => other === id).length > 1
              const keepsId: Slot =
                shown.stage._tag === 'Sliding' && shown.stage.dir === 'Prev'
                  ? 'Prev'
                  : 'Next'
              return (
                <StageSlotMemo
                  key={
                    id === undefined
                      ? slot
                      : isTwice && slot !== keepsId
                        ? `${id}-${slot}`
                        : id
                  }
                  slot={slot}
                  entry={entry}
                  isFullscreen={isFullscreen}
                  zoom={slot === 'Current' ? shown.zoom : noZoom}
                  config={config}
                  dispatch={stableDispatch}
                />
              )
            })}
          </div>
          {count > 1 && (
            // In fullscreen they hide with the controls, but stay for a
            // keyboard (they show while focused) and a screen reader
            <div
              data-gallery-slide-buttons={
                isFullscreen && !controlsShown ? 'hidden' : 'shown'
              }
              className={cn(
                'contents',
                isFullscreen &&
                  !controlsShown &&
                  '*:pointer-events-none *:opacity-0 *:focus-visible:pointer-events-auto *:focus-visible:opacity-100',
              )}
            >
              {(['Prev', 'Next'] as const).map((dir) => (
                <SlideButtonMemo
                  key={dir}
                  dir={dir}
                  isEnabled={canGo(entries, dir, config.wrapAround)}
                  config={config}
                  dispatch={stableDispatch}
                />
              ))}
            </div>
          )}
          {isFullscreen && (
            <FullscreenControlsMemo
              item={titleItem}
              index={index}
              count={count}
              isShown={controlsShown}
              link={
                config.showLinkInFullscreen
                  ? O.some(
                      linkCaptionOf(
                        config.linkTexts,
                        config.item.url(titleItem),
                      ),
                    )
                  : O.none
              }
              config={config}
              dispatch={stableDispatch}
            />
          )}
        </div>
        {!isFullscreen && count > 1 && (
          <>
            <CarouselMemo
              items={allEntries(entries).map((entry) => entry.item)}
              currentId={targetId}
              config={config}
              dispatch={stableDispatch}
            />
            <CounterMemo index={index} count={count} config={config} />
          </>
        )}
      </div>,
    )
  }
}

// Re-renders only when the model changes (items compared with
// `config.itemEq`, the config by identity), and then only the parts that
// changed (Note [Memoized parts] in `part.tsx`). `dispatch` isn't compared:
// the gallery always calls the latest one.
export const GalleryMemo = memo(
  GalleryComponent,
  (prev, next) =>
    getModelEq(prev.model.config.itemEq).equals(prev.model, next.model) &&
    prev.className === next.className,
) as <Item>(props: Props<Item>) => ReactElement | null

// The memoized parts, to compose an own view of the gallery
export * from './part'

// Re-exported so a `ui` override can start from the default look
export {
  audioRenderer,
  chevronIcon,
  closeIcon,
  defaultActionsView,
  defaultBackdropView,
  defaultCarouselView,
  defaultCounterView,
  defaultFullscreenControlsView,
  defaultRenderers,
  defaultSlideButtonView,
  defaultThumbnailView,
  defaultTitleBarView,
  downloadIcon,
  enterFullscreenIcon,
  exitFullscreenIcon,
  fileIcon,
  fileRenderer,
  iconButtonClass,
  imageRenderer,
  ItemLink,
  ItemLinkMemo,
  pdfRenderer,
  textRenderer,
  videoRenderer,
} from './view'
