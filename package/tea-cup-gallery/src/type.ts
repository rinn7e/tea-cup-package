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
import * as A from 'fp-ts/Array'
import * as EqClass from 'fp-ts/Eq'
import * as O from 'fp-ts/Option'
import * as B from 'fp-ts/boolean'
import * as N from 'fp-ts/number'
import * as S from 'fp-ts/string'
import { type CSSProperties, type JSX, type MouseEventHandler } from 'react'
import { type Dispatcher } from 'tea-cup-fp'

// Config
// ---------------------------------

// What an item is, which picks its renderer (`Ui.renderers`). The built-in
// kinds have a default renderer; an app may use kinds of its own (any other
// string) and give their renderers in `ui.renderers`.
export type BuiltinKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'file'

export type Kind = BuiltinKind | (string & {})

// A file to save: where it is and the name to save it under
export type Download = { url: string; fileName: string }

// How the gallery reads an item of the app. Declared as methods, so a
// `Config<Item>` is usable where a `Config<unknown>`'s methods are only
// passed through.
export type ItemConfig<Item> = {
  // Identifies the item in the messages (`GoTo`, a load) and the DOM ids.
  // Of items of an `Open` with the same id, only the first is shown.
  id(item: Item): string
  // Shown in the title bar, the thumbnail's label and as the `alt` text
  name(item: Item): string
  // Shown under the name, as given (the app formats it)
  date(item: Item): O.Option<string>
  // The source the renderer shows (image, video, audio, PDF, text)
  url(item: Item): string
  // A small picture for the thumbnail strip and the video poster
  thumbnailUrl(item: Item): O.Option<string>
  // Size in bytes, shown on the file card
  size(item: Item): O.Option<number>
  // The download action of the title bar and the file card
  download(item: Item): O.Option<Download>
}

// Where the gallery is rendered in the DOM.
export type Portal =
  | { _tag: 'Body' }
  | { _tag: 'Inline' }
  | { _tag: 'Container'; get: () => HTMLElement | null }

// How a swipe of a finger (or of two fingers on a trackpad) is read
export type SwipeConfig = {
  // Travel (px) before a press is read as a swipe, a pan or a tap
  slopPx: number
  // A swipe moves on once it went this share of the width...
  turnShare: number
  // ...or ends this fast (px/ms)
  flickSpeed: number
}

// What a two-finger swipe on a trackpad does (Note [Trackpad swipes] in
// `trackpad.ts`)
export type TrackpadSwipe =
  // One gesture, one step: the gallery slides once it went far enough
  | 'Step'
  // The strip follows the fingers, as in the Photos app of a Mac, and is
  // released (on, or back) where the momentum starts: a guess, as the
  // browser tells nothing when the fingers lift
  | 'Follow'

// Whether the gallery also asks the browser for element fullscreen
// (`requestFullscreen`) on top of its own CSS fullscreen
export type NativeFullscreen =
  // Wherever the element has `requestFullscreen`: on a desktop it hides the
  // browser's bars; in a WebKit app view of iOS 26 it shows WebKit's own
  // banner ("<page URL> is in full screen. Swipe down to exit.") and its
  // own swipe down to exit
  | 'Auto'
  // The CSS fullscreen only: no system banner, the gallery's own gestures
  | 'Never'

// The texts of the link caption of the fullscreen, for items without a
// link to show
export type LinkTexts = {
  // A `data:` URL: the item is inside the page
  embedded: (arg: { mediaType: string; isBase64: boolean }) => string
  // A `blob:` URL (a local file) or no URL
  none: string
}

export type ZoomConfig = {
  // The largest scale, 1 being the item fitted to the screen
  maxScale: number
  // The scale a double tap zooms to
  doubleTapScale: number
}

export type Config<Item> = {
  // Unique id, used to derive DOM ids
  id: string
  item: ItemConfig<Item>
  // Compares two items, for the memoized view
  itemEq: EqClass.Eq<Item>
  kindOf(item: Item): Kind
  // The gallery's accessible name (`aria-label` of its dialog)
  label: string
  // The next of the last item is the first, and the other way round. Off,
  // a swipe past an end resists and springs back.
  wrapAround: boolean
  // Duration (ms) of the slide to the next or previous item
  slideMs: number
  swipe: SwipeConfig
  trackpadSwipe: TrackpadSwipe
  // A downward swipe on an item that is not zoomed (nor a text scrolled
  // away from its top) closes the gallery, or leaves the fullscreen, as in
  // iOS Photos
  swipeDownToDismiss: boolean
  nativeFullscreen: NativeFullscreen
  // The fullscreen controls show the link of the current item
  showLinkInFullscreen: boolean
  linkTexts: LinkTexts
  zoom: ZoomConfig
  // A second tap within this time (ms) is a double tap; a single tap waits
  // that long before it acts
  doubleTapMs: number
  // The fullscreen controls hide this long (ms) after they were shown;
  // `none`: they stay until the next tap
  controlsHideMs: O.Option<number>
  // The text renderer reads this many bytes of a text file at most
  textLimitBytes: number
  portal: Portal
  ui?: Ui<Item>
}

// The config is behaviour (functions, numbers, views): the owner replaces
// it as a whole to change it, and an update of the gallery keeps the same
// object. So the same object is the same config: an exact and cheap `Eq`,
// where comparing its functions is impossible.
export const getConfigEq = <Item>(): EqClass.Eq<Config<Item>> => ({
  equals: (x, y) => x === y,
})

// Model
// ---------------------------------

// What the gallery knows of an item's content: whether the default
// renderer's image, video or audio loaded, and the text of a text item.
// `Idle`: nothing asked yet (a media element is loading as soon as it is
// rendered; a text is fetched once its slot is on screen).
export type Load =
  | { _tag: 'Idle' }
  | { _tag: 'Loading' }
  | { _tag: 'Loaded' }
  // `isPartial`: only the first `textLimitBytes` were read
  | { _tag: 'LoadedText'; text: string; isPartial: boolean }
  | { _tag: 'Failed' }

export const LoadEq: EqClass.Eq<Load> = {
  equals: (x, y) => {
    switch (x._tag) {
      case 'Idle':
      case 'Loading':
      case 'Loaded':
      case 'Failed':
        return x._tag === y._tag
      case 'LoadedText':
        return (
          y._tag === 'LoadedText' &&
          x.text === y.text &&
          x.isPartial === y.isPartial
        )
    }
  },
}

export type Entry<Item> = { item: Item; load: Load }

export const getEntryEq = <Item>(
  itemEq: EqClass.Eq<Item>,
): EqClass.Eq<Entry<Item>> =>
  EqClass.struct<Entry<Item>>({ item: itemEq, load: LoadEq })

// The items, split around the one shown: a zipper, so the current item
// always exists and is always one of the items
export type Entries<Item> = {
  before: Entry<Item>[]
  current: Entry<Item>
  after: Entry<Item>[]
}

export const getEntriesEq = <Item>(
  itemEq: EqClass.Eq<Item>,
): EqClass.Eq<Entries<Item>> =>
  EqClass.struct<Entries<Item>>({
    before: A.getEq(getEntryEq(itemEq)),
    current: getEntryEq(itemEq),
    after: A.getEq(getEntryEq(itemEq)),
  })

export type Dir = 'Prev' | 'Next'

export const DirEq: EqClass.Eq<Dir> = S.Eq

export type Point = { x: number; y: number }

export const PointEq: EqClass.Eq<Point> = EqClass.struct<Point>({
  x: N.Eq,
  y: N.Eq,
})

// A tap on the zoomable item waits `doubleTapMs` for a second one: the
// first tap of a double tap must not act. It waits only at rest (in
// `Resting`): a finger that starts a gesture drops it.
export type Tap =
  | { _tag: 'None' }
  | { _tag: 'Waiting'; at: Point; time: number; token: number }

export const TapEq: EqClass.Eq<Tap> = {
  equals: (x, y) =>
    x._tag === 'None'
      ? y._tag === 'None'
      : y._tag === 'Waiting' &&
        PointEq.equals(x.at, y.at) &&
        x.time === y.time &&
        x.token === y.token,
}

// The strip of slots `[previous, current, next]`.
//
// Resting ─SwipeStarted→ Dragging ─SwipeReleased→ Sliding | Resting
// Resting ─Go→ Sliding ─(transitionend)→ Resting (the next item current)
// Resting ─DismissStarted→ Dismissing ─DismissReleased→ closed | Resting
export type Stage =
  // At rest on the current item. `animate`: it got there by springing back
  // from a swipe (a transition); after a slide the strip jumps back to the
  // middle slot with the new current item, with no transition.
  // `tap`: a tap waiting for a second one.
  | { _tag: 'Resting'; animate: boolean; tap: Tap }
  // A finger (or a trackpad) moves the strip. The view follows it itself,
  // without a message per move; the model only knows a swipe is under way.
  | { _tag: 'Dragging' }
  // A finger drags the current item down to dismiss it; the view follows
  // it, as for `Dragging`
  | { _tag: 'Dismissing' }
  // Sliding to the previous or next item; it becomes the current one on
  // `SlideEnd`. `seq` tells this slide's timeout from a later one's.
  | { _tag: 'Sliding'; dir: Dir; seq: number }

export const StageEq: EqClass.Eq<Stage> = {
  equals: (x, y) => {
    switch (x._tag) {
      case 'Resting':
        return (
          y._tag === 'Resting' &&
          x.animate === y.animate &&
          TapEq.equals(x.tap, y.tap)
        )
      case 'Dragging':
      case 'Dismissing':
        return y._tag === x._tag
      case 'Sliding':
        return y._tag === 'Sliding' && x.dir === y.dir && x.seq === y.seq
    }
  },
}

// The zoom of the current item: `scale` 1 is the item fitted to the screen
// (and then `x`, `y` are 0); `x`, `y` move its center from the center of
// the screen (px).
export type Zoom = { scale: number; x: number; y: number }

export const ZoomEq: EqClass.Eq<Zoom> = EqClass.struct<Zoom>({
  scale: N.Eq,
  x: N.Eq,
  y: N.Eq,
})

// The size of what is zoomed and of the place it is shown in, measured when
// a gesture starts and sent with the message, to clamp the zoom
export type Size = { width: number; height: number }

export type Geometry = {
  // The slot the item is shown in
  viewport: Size
  // The item fitted in it, at scale 1
  content: Size
}

export type Controls =
  | { _tag: 'Hidden' }
  // `token`: a hide timer of an earlier showing doesn't hide this one
  | { _tag: 'Shown'; token: number }

export const ControlsEq: EqClass.Eq<Controls> = {
  equals: (x, y) =>
    x._tag === 'Hidden'
      ? y._tag === 'Hidden'
      : y._tag === 'Shown' && x.token === y.token,
}

// Where the browser's fullscreen element is: the gallery root (the
// gallery asked for it), inside the gallery (a video in its player's own
// fullscreen, on top of the gallery), or elsewhere (or none). Each case
// means something else to the gallery, so they are not one boolean.
export type FullscreenElement = 'Root' | 'Inside' | 'Elsewhere'

// The gallery's fullscreen: the title bar and the thumbnails hide, the item
// takes the whole screen on black, and the controls show on a tap. Always
// done by the gallery's own CSS (it covers the viewport); where the browser
// has element fullscreen, the gallery asks for it too (`native` once the
// browser granted it), which also hides the browser's own bars.
export type Fullscreen =
  | { _tag: 'Off' }
  | { _tag: 'On'; native: boolean; controls: Controls }

export const FullscreenEq: EqClass.Eq<Fullscreen> = {
  equals: (x, y) =>
    x._tag === 'Off'
      ? y._tag === 'Off'
      : y._tag === 'On' &&
        x.native === y.native &&
        ControlsEq.equals(x.controls, y.controls),
}

// Everything of an open gallery, gone with it when it closes
export type Shown<Item> = {
  entries: Entries<Item>
  stage: Stage
  zoom: Zoom
  // Set by a renderer (`LockSwipe`), e.g. while its own content is zoomed:
  // a press doesn't swipe. Cleared when the current item changes.
  isSwipeLocked: boolean
  fullscreen: Fullscreen
}

export const getShownEq = <Item>(
  itemEq: EqClass.Eq<Item>,
): EqClass.Eq<Shown<Item>> =>
  EqClass.struct<Shown<Item>>({
    entries: getEntriesEq(itemEq),
    stage: StageEq,
    zoom: ZoomEq,
    isSwipeLocked: B.Eq,
    fullscreen: FullscreenEq,
  })

export type Gallery<Item> =
  | { _tag: 'Closed' }
  | { _tag: 'Open'; shown: Shown<Item> }

export const getGalleryEq = <Item>(
  itemEq: EqClass.Eq<Item>,
): EqClass.Eq<Gallery<Item>> => ({
  equals: (x, y) =>
    x._tag === 'Closed'
      ? y._tag === 'Closed'
      : y._tag === 'Open' && getShownEq(itemEq).equals(x.shown, y.shown),
})

export type Model<Item> = {
  gallery: Gallery<Item>
  // Counts the timers started (slides, taps, controls), so a timer of an
  // earlier one is ignored
  seq: number
  config: Config<Item>
}

export const getModelEq = <Item>(
  itemEq: EqClass.Eq<Item>,
): EqClass.Eq<Model<Item>> =>
  EqClass.struct<Model<Item>>({
    gallery: getGalleryEq(itemEq),
    seq: N.Eq,
    config: getConfigEq<Item>(),
  })

// Msg
// ---------------------------------

// What a tap landed on: the zoomable item (an image), other content (a
// card, a text), or the space around the item. A tap on the item shows or
// hides the fullscreen controls; a tap beside it leaves the fullscreen, or
// closes the gallery.
export type TapTarget = 'Zoomable' | 'Content' | 'Backdrop'

export type Msg<Item> =
  // Open the gallery on `current`, among `items` (`current` is put first
  // when it isn't one of them, compared by `item.id`)
  | { _tag: 'Open'; items: Item[]; current: Item }
  | { _tag: 'Close' }
  // Slide to the previous or next item (buttons, keys)
  | { _tag: 'Go'; dir: Dir }
  // Show the item with this id at once (a thumbnail)
  | { _tag: 'GoTo'; id: string }
  // A finger or a trackpad started moving the strip
  | { _tag: 'SwipeStarted' }
  // ...and let it go `dx` px from where it was, at `velocity` px/ms, in a
  // slot `width` px wide
  | { _tag: 'SwipeReleased'; dx: number; velocity: number; width: number }
  // A finger started dragging the current item down
  | { _tag: 'DismissStarted' }
  // ...and let it go `dy` px down from where it was, at `velocity` px/ms,
  // in a slot `height` px high
  | { _tag: 'DismissReleased'; dy: number; velocity: number; height: number }
  // The browser took the gesture over (`pointercancel`): a swipe or a
  // dismiss springs back
  | { _tag: 'SwipeCancelled' }
  // The strip's own transition finished
  | { _tag: 'SlideEnd' }
  // Fallback for a `transitionend` that never fires
  | { _tag: 'SlideTimeout'; seq: number }
  // A tap (no swipe, no pan) at `at`, relative to the center of the slot.
  // `geometry`: measured for a tap on a zoomable item
  | {
      _tag: 'Tapped'
      target: TapTarget
      at: Point
      time: number
      geometry: O.Option<Geometry>
    }
  | { _tag: 'TapSettled'; token: number }
  // A pinch, a pan, a wheel zoom ended: the zoom it left (clamped by the
  // view with the same functions `update` uses)
  | { _tag: 'ZoomCommitted'; zoom: Zoom }
  | { _tag: 'ResetZoom' }
  // From a custom renderer: stop (or allow again) the swipes, e.g. while
  // its content is zoomed or scrolled sideways
  | { _tag: 'LockSwipe'; isLocked: boolean }
  | { _tag: 'EnterFullscreen' }
  | { _tag: 'ExitFullscreen' }
  | { _tag: 'ToggleFullscreen' }
  // The browser's fullscreen element changed; where it is now
  | { _tag: 'FullscreenChanged'; element: FullscreenElement }
  | { _tag: 'ShowControls' }
  | { _tag: 'ToggleControls' }
  | { _tag: 'HideControls'; token: number }
  // The default renderers: an image, video or audio loaded or failed
  | { _tag: 'MediaLoaded'; id: string }
  | { _tag: 'MediaFailed'; id: string }
  | {
      _tag: 'TextFetched'
      id: string
      result: O.Option<{ text: string; isPartial: boolean }>
    }
  // Play or pause the current video or audio (the Space key)
  | { _tag: 'TogglePlay' }
  | { _tag: 'NoOp' }

// View
// ---------------------------------

export type Slot = 'Prev' | 'Current' | 'Next'

// Spread on the element a renderer zooms (the default image renderer's
// wrapper of the picture). Only the current slot's element zooms.
export type ZoomLayerAttrs = {
  'data-gallery-zoom-layer': Slot
  style: CSSProperties
}

export type RendererArg<Item> = {
  item: Item
  kind: Kind
  load: Load
  slot: Slot
  isFullscreen: boolean
  zoomLayer: ZoomLayerAttrs
  config: Config<Item>
  dispatch: Dispatcher<Msg<Item>>
}

// Draws an item in its slot. Mark the elements the gallery must tell apart:
// - `data-gallery-content`: the item itself (a tap there is not on the
//   backdrop, so it doesn't close the gallery);
// - `data-gallery-zoom-content`: the zoomable picture inside the zoom layer
//   (a tap toggles the fullscreen, a double tap or a pinch zooms);
// - `data-gallery-no-gesture`: an element that keeps its own gestures (no
//   swipe, no tap starts there).
// An element that scrolls (`overflow: auto`, even with nothing to scroll)
// needs `touch-action: pan-y` (`touch-pan-y`): the gallery's `touch-action:
// none` stops at a scroll container, so without it the browser takes a
// finger's swipe over it for its own pan and the swipe is cancelled.
export type Renderer<Item> = (arg: RendererArg<Item>) => JSX.Element

export type TitleBarArg<Item> = {
  item: Item
  index: number
  count: number
  // The title bar's actions (`ui.actions`), rendered
  actions: JSX.Element
  config: Config<Item>
  dispatch: Dispatcher<Msg<Item>>
}

export type ActionsArg<Item> = {
  item: Item
  isFullscreen: boolean
  config: Config<Item>
  dispatch: Dispatcher<Msg<Item>>
}

export type SlideButtonArg = {
  dir: Dir
  // Whether there is an item that way (`wrapAround` off, at an end)
  isEnabled: boolean
  onClick: MouseEventHandler<HTMLButtonElement>
}

// Spread on the thumbnail's root element: its id (scrolled into view) and
// its click
export type ThumbnailAttrs = {
  id: string
  'data-gallery-thumbnail': string
  'aria-current': 'true' | undefined
  onClick: MouseEventHandler<HTMLElement>
}

export type ThumbnailArg<Item> = {
  item: Item
  kind: Kind
  isCurrent: boolean
  attrs: ThumbnailAttrs
  config: Config<Item>
}

export type CarouselArg<Item> = {
  // The thumbnails, rendered with `ui.thumbnail`
  thumbnails: JSX.Element[]
  config: Config<Item>
}

export type CounterArg = { index: number; count: number }

export type BackdropArg = { isFullscreen: boolean }

// The link caption of the fullscreen: the text to show, and the link when
// the item has a real one
export type LinkCaption = { text: string; href: O.Option<string> }

export const LinkCaptionEq: EqClass.Eq<LinkCaption> =
  EqClass.struct<LinkCaption>({ text: S.Eq, href: O.getEq(S.Eq) })

// Over the stage in fullscreen: mark its root `data-gallery-content`, so a
// tap on it shows or hides the controls instead of leaving the fullscreen
// as a tap beside the item does
export type FullscreenControlsArg<Item> = {
  item: Item
  index: number
  count: number
  isShown: boolean
  // With `showLinkInFullscreen`: the caption of the current item
  link: O.Option<LinkCaption>
  config: Config<Item>
  dispatch: Dispatcher<Msg<Item>>
}

// The gallery's look; each view has an exported default (in
// `component.tsx`) to start from
export type Ui<Item> = {
  titleBar?: (arg: TitleBarArg<Item>) => JSX.Element
  actions?: (arg: ActionsArg<Item>) => JSX.Element
  slideButton?: (arg: SlideButtonArg) => JSX.Element
  carousel?: (arg: CarouselArg<Item>) => JSX.Element
  thumbnail?: (arg: ThumbnailArg<Item>) => JSX.Element
  counter?: (arg: CounterArg) => JSX.Element
  backdrop?: (arg: BackdropArg) => JSX.Element
  fullscreenControls?: (arg: FullscreenControlsArg<Item>) => JSX.Element
  // By kind; an app's own kinds go here too
  renderers?: Partial<Record<Kind, Renderer<Item>>>
  // For a kind without a renderer (default: the file card)
  fallbackRenderer?: Renderer<Item>
}

export type Props<Item> = {
  model: Model<Item>
  dispatch: Dispatcher<Msg<Item>>
  className?: string
}
