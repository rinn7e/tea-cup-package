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
import { delayCmd } from '@rinn7e/tea-cup-prelude'
import * as EqClass from 'fp-ts/Eq'
import * as O from 'fp-ts/Option'
import { pipe } from 'fp-ts/function'
import { Cmd } from 'tea-cup-fp'

import {
  exitFullscreenCmd,
  fetchTextCmd,
  focusGalleryCmd,
  pauseSideMediaCmd,
  requestFullscreenCmd,
  scrollThumbnailCmd,
  togglePlayCmd,
} from './effect'
import { decideRelease, isDismiss, isDoubleTap } from './gesture'
import {
  type Config,
  type Dir,
  type Entries,
  type Fullscreen,
  type FullscreenElement,
  type ItemConfig,
  type Kind,
  type Load,
  type Model,
  type Msg,
  type Shown,
  type Stage,
  type Ui,
} from './type'
import {
  canGo,
  defaultLinkTexts,
  entriesOf,
  focusId,
  modifyLoad,
  step,
  visibleEntries,
} from './util'
import { noZoom, toggleZoom } from './zoom'

// Defaults
// ---------------------------------

// `ui` overrides the default views (an app's own look)
export const defaultConfig = <Item>(
  id: string,
  item: ItemConfig<Item>,
  itemEq: EqClass.Eq<Item>,
  kindOf: (item: Item) => Kind,
  ui?: Ui<Item>,
): Config<Item> => ({
  id,
  item,
  itemEq,
  kindOf,
  label: 'Gallery',
  wrapAround: true,
  slideMs: 300,
  swipe: { slopPx: 10, turnShare: 0.15, flickSpeed: 0.4 },
  trackpadSwipe: 'Step',
  swipeDownToDismiss: true,
  nativeFullscreen: 'Auto',
  showLinkInFullscreen: false,
  linkTexts: defaultLinkTexts,
  zoom: { maxScale: 4, doubleTapScale: 2.5 },
  doubleTapMs: 250,
  controlsHideMs: O.some(3000),
  textLimitBytes: 64 * 1024,
  portal: { _tag: 'Body' },
  ui,
})

export const defaultModel = <Item>(config: Config<Item>): Model<Item> => ({
  gallery: { _tag: 'Closed' },
  seq: 0,
  config,
})

// Effects
// ---------------------------------

type Step<Item> = [Model<Item>, Cmd<Msg<Item>>]

const noOp = <Item>(cmd: Cmd<{ _tag: 'NoOp' }>): Cmd<Msg<Item>> =>
  cmd.map((m): Msg<Item> => m)

const unchanged = <Item>(model: Model<Item>): Step<Item> => [model, Cmd.none()]

const withShown = <Item>(
  model: Model<Item>,
  shown: Shown<Item>,
): Model<Item> => ({
  ...model,
  gallery: { _tag: 'Open', shown },
})

// Runs `f` on an open gallery; a closed one ignores the message
const whenOpen =
  <Item>(f: (shown: Shown<Item>) => (model: Model<Item>) => Step<Item>) =>
  (model: Model<Item>): Step<Item> =>
    model.gallery._tag === 'Open'
      ? f(model.gallery.shown)(model)
      : unchanged(model)

// Starts the text fetches of the text items on screen, for the default text
// renderer (an app's own renderer of `text` reads its text itself)
const loadVisible = <Item>(model: Model<Item>): Step<Item> => {
  const config = model.config
  if (model.gallery._tag === 'Closed' || config.ui?.renderers?.text) {
    return unchanged(model)
  } else {
    const shown = model.gallery.shown
    const toFetch = visibleEntries(shown.entries, config.wrapAround).filter(
      (entry) =>
        entry.load._tag === 'Idle' && config.kindOf(entry.item) === 'text',
    )
    const ids = toFetch.map((entry) => config.item.id(entry.item))
    const entries = ids.reduce(
      (acc, id) =>
        modifyLoad(config, id, (): Load => ({ _tag: 'Loading' }))(acc),
      shown.entries,
    )
    return [
      withShown(model, { ...shown, entries }),
      Cmd.batch(
        toFetch.map((entry) =>
          fetchTextCmd(
            config.item.url(entry.item),
            config.textLimitBytes,
            (result): Msg<Item> => ({
              _tag: 'TextFetched',
              id: config.item.id(entry.item),
              result,
            }),
          ),
        ),
      ),
    ]
  }
}

const andThen =
  <Item>(f: (model: Model<Item>) => Step<Item>) =>
  ([model, cmd]: Step<Item>): Step<Item> => {
    const [next, nextCmd] = f(model)
    return [next, Cmd.batch([cmd, nextCmd])]
  }

// Shows `entries` (a new current item) at rest, with no transition: the
// zoom and the swipe lock were the last item's
const settleOn =
  <Item>(entries: Entries<Item>, behavior: ScrollBehavior) =>
  (shown: Shown<Item>) =>
  (model: Model<Item>): Step<Item> =>
    pipe(
      [
        withShown(model, {
          ...shown,
          entries,
          stage: { _tag: 'Resting', animate: false, tap: { _tag: 'None' } },
          zoom: noZoom,
          isSwipeLocked: false,
        }),
        Cmd.batch([
          noOp<Item>(
            scrollThumbnailCmd(
              model.config.id,
              model.config.item.id(entries.current.item),
              behavior,
            ),
          ),
          // The item that left keeps its element in a side slot
          noOp<Item>(pauseSideMediaCmd(model.config.id)),
        ]),
      ],
      andThen(loadVisible),
    )

// A slide under way ends at once: its target becomes the current item
const finishSlide =
  <Item>(shown: Shown<Item>) =>
  (model: Model<Item>): Step<Item> => {
    if (shown.stage._tag === 'Sliding') {
      return pipe(
        step(shown.entries, shown.stage.dir, model.config.wrapAround),
        O.fold(
          () =>
            unchanged(
              withShown(model, {
                ...shown,
                stage: {
                  _tag: 'Resting',
                  animate: false,
                  tap: { _tag: 'None' },
                },
              }),
            ),
          (entries) => settleOn<Item>(entries, 'smooth')(shown)(model),
        ),
      )
    } else {
      return unchanged(model)
    }
  }

// Slides to the neighbour that way, from wherever the strip is
const slide =
  <Item>(dir: Dir) =>
  (shown: Shown<Item>) =>
  (model: Model<Item>): Step<Item> => {
    const seq = model.seq + 1
    return [
      withShown(
        { ...model, seq },
        { ...shown, stage: { _tag: 'Sliding', dir, seq } },
      ),
      delayCmd<Msg<Item>>(model.config.slideMs + 100, {
        _tag: 'SlideTimeout',
        seq,
      }),
    ]
  }

// Fullscreen
// ---------------------------------

const setFullscreen = <Item>(
  model: Model<Item>,
  shown: Shown<Item>,
  fullscreen: Fullscreen,
): Model<Item> => withShown(model, { ...shown, fullscreen })

const showControls =
  <Item>(shown: Shown<Item>) =>
  (model: Model<Item>): Step<Item> => {
    if (shown.fullscreen._tag === 'Off') {
      return unchanged(model)
    } else {
      const token = model.seq + 1
      return [
        setFullscreen({ ...model, seq: token }, shown, {
          ...shown.fullscreen,
          controls: { _tag: 'Shown', token },
        }),
        pipe(
          model.config.controlsHideMs,
          O.fold(
            () => Cmd.none<Msg<Item>>(),
            (ms) => delayCmd<Msg<Item>>(ms, { _tag: 'HideControls', token }),
          ),
        ),
      ]
    }
  }

const toggleControls =
  <Item>(shown: Shown<Item>) =>
  (model: Model<Item>): Step<Item> => {
    if (shown.fullscreen._tag === 'Off') {
      return unchanged(model)
    } else if (shown.fullscreen.controls._tag === 'Shown') {
      return unchanged(
        setFullscreen(model, shown, {
          ...shown.fullscreen,
          controls: { _tag: 'Hidden' },
        }),
      )
    } else {
      return showControls(shown)(model)
    }
  }

const enterFullscreen =
  <Item>(shown: Shown<Item>) =>
  (model: Model<Item>): Step<Item> => {
    if (shown.fullscreen._tag === 'On') {
      return unchanged(model)
    } else {
      return [
        setFullscreen(model, shown, {
          _tag: 'On',
          native: false,
          controls: { _tag: 'Hidden' },
        }),
        model.config.nativeFullscreen === 'Auto'
          ? noOp<Item>(requestFullscreenCmd(model.config.id))
          : Cmd.none<Msg<Item>>(),
      ]
    }
  }

// Out of the fullscreen. The strip is not drawn in it, so it comes back
// scrolled to its start: scroll it to the item the fullscreen ended on
const leaveFullscreen = <Item>(
  model: Model<Item>,
  shown: Shown<Item>,
): Step<Item> => [
  setFullscreen(model, shown, { _tag: 'Off' }),
  noOp<Item>(
    scrollThumbnailCmd(
      model.config.id,
      model.config.item.id(shown.entries.current.item),
      'instant',
    ),
  ),
]

const exitFullscreen =
  <Item>(shown: Shown<Item>) =>
  (model: Model<Item>): Step<Item> => {
    if (shown.fullscreen._tag === 'Off') {
      return unchanged(model)
    } else {
      const [left, scroll] = leaveFullscreen(model, shown)
      return [
        left,
        Cmd.batch([scroll, noOp<Item>(exitFullscreenCmd(model.config.id))]),
      ]
    }
  }

// Handlers
// ---------------------------------

export const openHandler =
  <Item>(items: Item[], current: Item) =>
  (model: Model<Item>): Step<Item> => {
    const config = model.config
    const entries = entriesOf(config, items, current)
    const wasOpen = model.gallery._tag === 'Open'
    // Opened again while open (new items): the fullscreen stays, and so
    // does a finger on the strip or the item, so its release still lands
    const fullscreen: Fullscreen =
      model.gallery._tag === 'Open'
        ? model.gallery.shown.fullscreen
        : { _tag: 'Off' }
    const stage: Stage =
      model.gallery._tag === 'Open' && isUnderFinger(model.gallery.shown)
        ? model.gallery.shown.stage
        : { _tag: 'Resting', animate: false, tap: { _tag: 'None' } }
    return pipe(
      [
        withShown(model, {
          entries,
          stage,
          zoom: noZoom,
          isSwipeLocked: false,
          fullscreen,
        }),
        Cmd.batch([
          wasOpen
            ? Cmd.none<Msg<Item>>()
            : noOp<Item>(focusGalleryCmd(config.id)),
          noOp<Item>(
            scrollThumbnailCmd(
              config.id,
              config.item.id(entries.current.item),
              'instant',
            ),
          ),
        ]),
      ],
      andThen(loadVisible),
    )
  }

export const closeHandler = <Item>(model: Model<Item>): Step<Item> => {
  if (model.gallery._tag === 'Closed') {
    return unchanged(model)
  } else {
    return [
      { ...model, gallery: { _tag: 'Closed' } },
      // The view gives the focus back once it stops showing the gallery
      noOp<Item>(exitFullscreenCmd(model.config.id)),
    ]
  }
}

// A finger holds the strip (a swipe) or the item (a swipe down)
const isUnderFinger = <Item>(shown: Shown<Item>): boolean =>
  shown.stage._tag === 'Dragging' || shown.stage._tag === 'Dismissing'

export const goHandler = <Item>(dir: Dir) =>
  whenOpen<Item>((shown) => (model) => {
    const wrapAround = model.config.wrapAround
    switch (shown.stage._tag) {
      case 'Dragging':
      case 'Dismissing':
        // A finger holds the strip, or the item
        return unchanged(model)
      case 'Sliding':
        // Pressed again mid-slide: that slide ends at once, and the strip
        // jumps one more (a held arrow key goes quickly)
        return pipe(
          finishSlide(shown)(model),
          andThen(
            whenOpen<Item>(
              (after) => (m) =>
                pipe(
                  step(after.entries, dir, wrapAround),
                  O.fold(
                    () => unchanged(m),
                    (entries) => settleOn<Item>(entries, 'smooth')(after)(m),
                  ),
                ),
            ),
          ),
        )
      case 'Resting':
        return canGo(shown.entries, dir, wrapAround)
          ? slide<Item>(dir)(shown)(model)
          : unchanged(model)
    }
  })

export const goToHandler = <Item>(id: string) =>
  whenOpen<Item>(
    (shown) => (model) =>
      pipe(
        focusId(model.config, shown.entries, id),
        O.fold(
          () => unchanged(model),
          (entries) =>
            isUnderFinger(shown)
              ? unchanged(model)
              : settleOn<Item>(entries, 'smooth')(shown)(model),
        ),
      ),
  )

// A swipe that starts mid-slide ends the slide first
const swipeStartedHandler = <Item>() =>
  whenOpen<Item>(
    (shown) => (model) =>
      pipe(
        shown.stage._tag === 'Sliding'
          ? finishSlide(shown)(model)
          : unchanged(model),
        andThen(
          whenOpen<Item>(
            (after) => (m) =>
              unchanged(
                withShown(m, { ...after, stage: { _tag: 'Dragging' } }),
              ),
          ),
        ),
      ),
  )

export const swipeReleasedHandler = <Item>(release: {
  dx: number
  velocity: number
  width: number
}) =>
  whenOpen<Item>((shown) => (model) => {
    if (shown.stage._tag !== 'Dragging') {
      return unchanged(model)
    } else {
      const config = model.config
      return pipe(
        decideRelease(release, config.swipe, (dir) =>
          canGo(shown.entries, dir, config.wrapAround),
        ),
        O.fold(
          () =>
            unchanged(
              withShown(model, {
                ...shown,
                stage: {
                  _tag: 'Resting',
                  animate: true,
                  tap: { _tag: 'None' },
                },
              }),
            ),
          (dir) => slide<Item>(dir)(shown)(model),
        ),
      )
    }
  })

// A swipe down started: from rest, or ending a slide first
const dismissStartedHandler = <Item>() =>
  whenOpen<Item>(
    (shown) => (model) =>
      !model.config.swipeDownToDismiss || shown.stage._tag === 'Dragging'
        ? unchanged(model)
        : pipe(
            shown.stage._tag === 'Sliding'
              ? finishSlide(shown)(model)
              : unchanged(model),
            andThen(
              whenOpen<Item>(
                (after) => (m) =>
                  unchanged(
                    withShown(m, { ...after, stage: { _tag: 'Dismissing' } }),
                  ),
              ),
            ),
          ),
  )

// A swipe down let go: past the share of the height or on a downward
// flick, it leaves the fullscreen, or closes the gallery; otherwise the
// item springs back
export const dismissReleasedHandler = <Item>(release: {
  dy: number
  velocity: number
  height: number
}) =>
  whenOpen<Item>((shown) => (model) => {
    if (shown.stage._tag !== 'Dismissing') {
      return unchanged(model)
    } else {
      const back: Shown<Item> = {
        ...shown,
        stage: { _tag: 'Resting', animate: true, tap: { _tag: 'None' } },
      }
      if (!isDismiss(release, model.config.swipe)) {
        return unchanged(withShown(model, back))
      } else if (shown.fullscreen._tag === 'On') {
        return exitFullscreen(back)(withShown(model, back))
      } else {
        return closeHandler(model)
      }
    }
  })

// A tap counts only at rest: while the strip slides, the item sliding in
// sits in an inert side slot, so a tap on it lands on the strip and reads
// as beside the item; under a finger there is no tap
const tappedHandler = <Item>(msg: Extract<Msg<Item>, { _tag: 'Tapped' }>) =>
  whenOpen<Item>((shown) => (model) => {
    const isFullscreen = shown.fullscreen._tag === 'On'
    if (shown.stage._tag !== 'Resting') {
      return unchanged(model)
    } else {
      return tappedAtRest(msg, shown, shown.stage, isFullscreen)(model)
    }
  })

const tappedAtRest =
  <Item>(
    msg: Extract<Msg<Item>, { _tag: 'Tapped' }>,
    shown: Shown<Item>,
    resting: Extract<Stage, { _tag: 'Resting' }>,
    isFullscreen: boolean,
  ) =>
  (model: Model<Item>): Step<Item> => {
    switch (msg.target) {
      case 'Backdrop':
        // Beside the item: leaves the fullscreen (the browser's too), or
        // closes the gallery
        return isFullscreen ? exitFullscreen(shown)(model) : closeHandler(model)
      case 'Content':
        return isFullscreen ? toggleControls(shown)(model) : unchanged(model)
      case 'Zoomable': {
        const tap = resting.tap
        if (
          tap._tag === 'Waiting' &&
          isDoubleTap(tap, msg, model.config.doubleTapMs)
        ) {
          // The second tap of a double tap: zoom, and the first never acts
          return unchanged(
            withShown(model, {
              ...shown,
              stage: { ...resting, tap: { _tag: 'None' } },
              zoom: pipe(
                msg.geometry,
                O.fold(
                  () => shown.zoom,
                  (geometry) =>
                    toggleZoom(shown.zoom, msg.at, geometry, model.config.zoom),
                ),
              ),
            }),
          )
        } else {
          const token = model.seq + 1
          return [
            withShown(
              { ...model, seq: token },
              {
                ...shown,
                stage: {
                  ...resting,
                  tap: { _tag: 'Waiting', at: msg.at, time: msg.time, token },
                },
              },
            ),
            delayCmd<Msg<Item>>(model.config.doubleTapMs, {
              _tag: 'TapSettled',
              token,
            }),
          ]
        }
      }
    }
  }

// No second tap came: the tap on the picture enters the fullscreen, or in
// fullscreen shows or hides the controls
const tapSettledHandler = <Item>(token: number) =>
  whenOpen<Item>((shown) => (model) => {
    const stage = shown.stage
    if (
      stage._tag === 'Resting' &&
      stage.tap._tag === 'Waiting' &&
      stage.tap.token === token
    ) {
      const cleared: Shown<Item> = {
        ...shown,
        stage: { ...stage, tap: { _tag: 'None' } },
      }
      const next = withShown(model, cleared)
      return cleared.fullscreen._tag === 'On'
        ? toggleControls(cleared)(next)
        : enterFullscreen(cleared)(next)
    } else {
      return unchanged(model)
    }
  })

const fullscreenChangedHandler = <Item>(element: FullscreenElement) =>
  whenOpen<Item>((shown) => (model) => {
    const fullscreen = shown.fullscreen
    if (element === 'Inside') {
      // A video in its player's own fullscreen, on top of the gallery: the
      // gallery stays as it is, and gets its own back when the video
      // leaves
      return unchanged(model)
    } else if (fullscreen._tag === 'On' && element === 'Root') {
      // Granted
      return unchanged(
        setFullscreen(model, shown, { ...fullscreen, native: true }),
      )
    } else if (fullscreen._tag === 'On' && fullscreen.native) {
      // The browser left it (Esc, a gesture of the OS)
      return leaveFullscreen(model, shown)
    } else if (fullscreen._tag === 'Off' && element === 'Root') {
      // Only the gallery asks for its own root: this is the answer to a
      // request the gallery left before the browser granted it (a tap
      // beside the item, a swipe down). Leave it again.
      return [model, noOp(exitFullscreenCmd(model.config.id))]
    } else if (
      fullscreen._tag === 'On' &&
      model.config.nativeFullscreen === 'Auto'
    ) {
      // In the CSS fullscreen only, with nothing in the browser's: its
      // request found a fullscreen that left right after (the late exit
      // above, after a re-enter; a video's own). Ask again; a browser that
      // refuses changes nothing.
      return [model, noOp(requestFullscreenCmd(model.config.id))]
    } else {
      return unchanged(model)
    }
  })

const setLoad = <Item>(id: string, f: (load: Load) => Load) =>
  whenOpen<Item>(
    (shown) => (model) =>
      unchanged(
        withShown(model, {
          ...shown,
          entries: modifyLoad(model.config, id, f)(shown.entries),
        }),
      ),
  )

// Update
// ---------------------------------

export const update = <Item>(
  msg: Msg<Item>,
  model: Model<Item>,
): [Model<Item>, Cmd<Msg<Item>>] => {
  switch (msg._tag) {
    case 'Open':
      return openHandler(msg.items, msg.current)(model)
    case 'Close':
      return closeHandler(model)
    case 'Go':
      return goHandler<Item>(msg.dir)(model)
    case 'GoTo':
      return goToHandler<Item>(msg.id)(model)
    case 'SwipeStarted':
      return swipeStartedHandler<Item>()(model)
    case 'SwipeReleased':
      return swipeReleasedHandler<Item>(msg)(model)
    case 'DismissStarted':
      return dismissStartedHandler<Item>()(model)
    case 'DismissReleased':
      return dismissReleasedHandler<Item>(msg)(model)
    case 'SwipeCancelled':
      return whenOpen<Item>(
        (shown) => (m) =>
          isUnderFinger(shown)
            ? unchanged(
                withShown(m, {
                  ...shown,
                  stage: {
                    _tag: 'Resting',
                    animate: true,
                    tap: { _tag: 'None' },
                  },
                }),
              )
            : unchanged(m),
      )(model)
    case 'SlideEnd':
      return whenOpen<Item>(finishSlide)(model)
    case 'SlideTimeout':
      return whenOpen<Item>(
        (shown) => (m) =>
          shown.stage._tag === 'Sliding' && shown.stage.seq === msg.seq
            ? finishSlide(shown)(m)
            : unchanged(m),
      )(model)
    case 'Tapped':
      return tappedHandler<Item>(msg)(model)
    case 'TapSettled':
      return tapSettledHandler<Item>(msg.token)(model)
    case 'ZoomCommitted':
      return whenOpen<Item>(
        (shown) => (m) => unchanged(withShown(m, { ...shown, zoom: msg.zoom })),
      )(model)
    case 'ResetZoom':
      return whenOpen<Item>(
        (shown) => (m) => unchanged(withShown(m, { ...shown, zoom: noZoom })),
      )(model)
    case 'LockSwipe':
      return whenOpen<Item>(
        (shown) => (m) =>
          unchanged(withShown(m, { ...shown, isSwipeLocked: msg.isLocked })),
      )(model)
    case 'EnterFullscreen':
      return whenOpen<Item>(enterFullscreen)(model)
    case 'ExitFullscreen':
      return whenOpen<Item>(exitFullscreen)(model)
    case 'ToggleFullscreen':
      return whenOpen<Item>((shown) =>
        shown.fullscreen._tag === 'On'
          ? exitFullscreen(shown)
          : enterFullscreen(shown),
      )(model)
    case 'FullscreenChanged':
      return fullscreenChangedHandler<Item>(msg.element)(model)
    case 'ShowControls':
      return whenOpen<Item>(showControls)(model)
    case 'ToggleControls':
      return whenOpen<Item>(toggleControls)(model)
    case 'HideControls':
      return whenOpen<Item>(
        (shown) => (m) =>
          shown.fullscreen._tag === 'On' &&
          shown.fullscreen.controls._tag === 'Shown' &&
          shown.fullscreen.controls.token === msg.token
            ? unchanged(
                setFullscreen(m, shown, {
                  ...shown.fullscreen,
                  controls: { _tag: 'Hidden' },
                }),
              )
            : unchanged(m),
      )(model)
    case 'MediaLoaded':
      return setLoad<Item>(msg.id, (): Load => ({ _tag: 'Loaded' }))(model)
    case 'MediaFailed':
      return setLoad<Item>(msg.id, (): Load => ({ _tag: 'Failed' }))(model)
    case 'TextFetched':
      return setLoad<Item>(
        msg.id,
        (load): Load =>
          load._tag !== 'Loading'
            ? load
            : pipe(
                msg.result,
                O.fold(
                  (): Load => ({ _tag: 'Failed' }),
                  (text): Load => ({ _tag: 'LoadedText', ...text }),
                ),
              ),
      )(model)
    case 'TogglePlay':
      return [model, noOp(togglePlayCmd(model.config.id))]
    case 'NoOp':
      return unchanged(model)
  }
}
