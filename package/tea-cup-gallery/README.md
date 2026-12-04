# `@rinn7e/tea-cup-gallery`

A lightbox gallery for React and The Elm Architecture, powered by `tea-cup-fp` and `fp-ts`: a list of items shown one at a time over the page, with swipes that follow the finger, zoom, a fullscreen that covers the screen on every device, and every view replaceable.

---

## Features

- **State in the model**: the items are a zipper (the current item always exists), and the stage of the strip (`Resting`, `Dragging`, `Dismissing`, `Sliding`), the zoom, the fullscreen and what each item loaded are explicit states, changed only by `update`.
- **Swipes that follow the finger**: the strip moves with a touch swipe, then moves on past 15 percent of the width or on a flick, or springs back. Past an end without wrap around it resists. A swipe over a video moves too, except on its timeline.
- **Trackpad**: a two-finger swipe on a trackpad moves one item per gesture, or (`trackpadSwipe: 'Follow'`) follows the fingers like the Photos app of a Mac. Either way it never steps twice for one gesture, and never goes back in the browser history. See [Trackpad](#trackpad).
- **Zoom**: pinch, double tap, ctrl + wheel (a trackpad pinch, except in Safari on a Mac, see `doc/design.md` section 12), and pan; a pan at the edge of the zoomed picture turns into a swipe, as in iOS Photos.
- **Swipe down to dismiss**: as in iOS Photos, a downward drag moves the item with the finger while the backdrop fades, and closes the gallery (or leaves the fullscreen) past a distance or on a flick. Never over a zoomed picture or a text scrolled away from its top.
- **A real fullscreen**: one `Fullscreen` state, kept in sync with the browser's. The gallery's own CSS fullscreen always covers the viewport; with `nativeFullscreen: 'Auto'` it also asks the browser for element fullscreen. The controls show on a tap, inside the safe area, and can show the link of the current item.
- **Renderers by kind**: image, video, audio, PDF, text and file, each replaceable, and kinds of the app's own.
- **Renders only what changed**: the view is made of memoized parts (title bar, slots, renderers, carousel, thumbnails, counter, slide buttons, fullscreen controls, link), each compared with an `Eq` of its own slice of the model. A step renders two thumbnails, not all of them; a tap or a gesture renders nothing. See [`doc/design.md`](doc/design.md), section 11.
- **Every view replaceable**: title bar, actions, slide buttons, thumbnail strip, thumbnail, counter, backdrop and fullscreen controls, each with an exported default to start from.
- **Focus**: the gallery takes the focus on open and gives it back when it stops showing (a close, the owner dropping the model, the view removed). It keeps the focus when the fullscreen removes the focused button. In fullscreen the hidden controls and slide buttons stay for a keyboard and a screen reader, and show while the focus is in them. On a touch screen the slide buttons are out of sight but still there for a screen reader, and show while a keyboard focuses them.
- **Keys left to the app**: the gallery listens to no key by itself; an opt-in `keyboardSub` binds Escape, Left, Right and Space.
- **Pure, tested logic**: the gesture decisions, the zoom, the wheel momentum detection and both trackpad modes are pure functions with unit tests; an example app and a Playwright suite (desktop and touch) cover the rest.

The design decisions are in [`doc/design.md`](doc/design.md).

---

## Installation

```bash
pnpm add @rinn7e/tea-cup-gallery
```

Peer dependencies:

```bash
pnpm add @rinn7e/tea-cup-prelude tea-cup-fp react-tea-cup fp-ts react react-dom
```

Import the mechanics stylesheet once (the strip, the zoom, the fullscreen):

```ts
import '@rinn7e/tea-cup-gallery/gallery.css'
```

The default views use Tailwind classes for their look. With Tailwind v4, let it scan the package:

```css
@source '../node_modules/@rinn7e/tea-cup-gallery/lib';
```

For the fullscreen to paint under the notch of a phone, the page needs `viewport-fit=cover`:

```html
<meta
  name="viewport"
  content="width=device-width, initial-scale=1, viewport-fit=cover"
/>
```

---

## Quick Start

### 1. Model

The type parameter is the item type of your app. `ItemConfig` tells the gallery how to read it, and `kindOf` which renderer shows it (`kindFromMime` reads a MIME type).

```ts
import * as Gallery from '@rinn7e/tea-cup-gallery'
import * as O from 'fp-ts/Option'

type Photo = { id: string; name: string; url: string; mime: string }

const photoConfig: Gallery.ItemConfig<Photo> = {
  id: (photo) => photo.id,
  name: (photo) => photo.name,
  date: () => O.none,
  url: (photo) => photo.url,
  thumbnailUrl: (photo) => O.some(photo.url),
  size: () => O.none,
  download: (photo) => O.some({ url: photo.url, fileName: photo.name }),
}

export type Model = { gallery: Gallery.Model<Photo> }

export type Msg = { _tag: 'GalleryMsg'; subMsg: Gallery.Msg<Photo> }

export const init = (): [Model, Cmd<Msg>] => [
  {
    gallery: Gallery.defaultModel(
      Gallery.defaultConfig('photos', photoConfig, PhotoEq, (photo) =>
        Gallery.kindFromMime(photo.mime),
      ),
    ),
  },
  Cmd.none(),
]
```

Customize the config by spreading the defaults:

```ts
const config: Gallery.Config<Photo> = {
  ...Gallery.defaultConfig('photos', photoConfig, PhotoEq, kindOf),
  label: 'Photos',
  wrapAround: false,
  textLimitBytes: 32 * 1024,
}
```

| Field                  | Default       | What it does                                                       |
| ---------------------- | ------------- | ------------------------------------------------------------------ |
| `label`                | `Gallery`     | The accessible name of the dialog                                  |
| `wrapAround`           | `true`        | The next of the last item is the first; off, the ends resist       |
| `slideMs`              | `300`         | Duration of a slide                                                |
| `swipe`                | 10, 0.15, 0.4 | `slopPx`, `turnShare` (of the width), `flickSpeed` (px/ms)         |
| `trackpadSwipe`        | `Step`        | `Step` (one gesture, one step) or `Follow` (under the fingers)     |
| `swipeDownToDismiss`   | `true`        | A swipe down closes the gallery, or leaves the fullscreen          |
| `nativeFullscreen`     | `Auto`        | `Auto` (also `requestFullscreen`) or `Never` (CSS fullscreen only) |
| `showLinkInFullscreen` | `false`       | The fullscreen controls show the link of the current item          |
| `linkTexts`            | see below     | The texts for items without a link (`embedded`, `none`)            |
| `zoom`                 | 4, 2.5        | `maxScale`, `doubleTapScale`                                       |
| `doubleTapMs`          | `250`         | A single tap waits this long for a second one                      |
| `controlsHideMs`       | `some(3000)`  | The fullscreen controls hide after this; `none` keeps them         |
| `textLimitBytes`       | `65536`       | The text renderer reads at most this many bytes                    |
| `portal`               | `Body`        | `Body`, `Inline` or `Container { get }`                            |
| `ui`                   | none          | The view overrides, see below                                      |

### 2. Update and subscriptions

```ts
case 'GalleryMsg': {
  const [gallery, cmd] = Gallery.update(msg.subMsg, model.gallery)
  return [
    { ...model, gallery },
    cmd.map((subMsg): Msg => ({ _tag: 'GalleryMsg', subMsg })),
  ]
}
```

```ts
export const subscriptions = (model: Model): Sub<Msg> =>
  Sub.batch<Gallery.Msg<Photo>>([
    // The browser's fullscreen, kept in sync: always batch it in
    Gallery.subscriptions(model.gallery),
    // Optional: Escape, Left, Right and Space (see Keyboard)
    Gallery.keyboardSub(model.gallery),
  ]).map((subMsg): Msg => ({ _tag: 'GalleryMsg', subMsg }))
```

Open it from anywhere with `{ _tag: 'Open', items, current }` (`current` is put first when it isn't one of `items`), and close it with `{ _tag: 'Close' }`. `Gallery.isOpen(model)` and `Gallery.currentItem(model)` read it.

### 3. View

```tsx
import { GalleryMemo } from '@rinn7e/tea-cup-gallery/component'

;<GalleryMemo
  model={model.gallery}
  dispatch={map(dispatch, (subMsg): Msg => ({ _tag: 'GalleryMsg', subMsg }))}
/>
```

`GalleryMemo` re-renders only when the model changes (items compared with `config.itemEq`, the config by identity: replace it as a whole to change it); `GalleryComponent` is the unmemoized one. Inside, each part is memoized on its own slice of the model, and the parts are exported (`TitleBarMemo`, `StageSlotMemo`, `ThumbnailMemo`, ...) with their `Props` and `Eq`. It renders in a portal over the page (`z-[1000]`; pass a `className` to change it) and keeps the page from scrolling behind it.

---

## Messages

| Message                                                 | What it does                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------- |
| `Open { items, current }`                               | Opens on `current`, or replaces the items of an open gallery              |
| `Close`                                                 | Closes and leaves the browser's fullscreen; the view gives the focus back |
| `Go { dir }`                                            | Slides to the `Prev` or `Next` item                                       |
| `GoTo { id }`                                           | Shows the item with this id at once                                       |
| `EnterFullscreen`, `ExitFullscreen`, `ToggleFullscreen` | The fullscreen                                                            |
| `ShowControls`, `ToggleControls`                        | The controls of the fullscreen                                            |
| `ResetZoom`                                             | Back to the fitted item                                                   |
| `LockSwipe { isLocked }`                                | From a custom renderer: no swipe while its content takes the gesture      |
| `TogglePlay`                                            | Plays or pauses the current video or audio                                |

The others come from the gallery's own view and subscription: the gestures (`SwipeStarted`, `SwipeReleased`, `SwipeCancelled`, `DismissStarted`, `DismissReleased`, `Tapped`, `ZoomCommitted`), the browser fullscreen (`FullscreenChanged`), the loads (`MediaLoaded`, `MediaFailed`, `TextFetched`) and the timers (`SlideEnd`, `SlideTimeout`, `TapSettled`, `HideControls`).

---

## Keyboard

The gallery listens to no key by itself, like `tea-cup-drawer`: which layer a key belongs to is the app's question (an Escape meant for a menu must not close the gallery). Two ways:

- Batch `Gallery.keyboardSub(model.gallery)` into the subscriptions. While open, Escape leaves the fullscreen or closes, Left and Right move, and Space plays or pauses the current video or audio (on any other item it stays the page's, to scroll a PDF or a text). A field or content marked `data-gallery-no-gesture` keeps all of these keys, a focused player keeps the arrows and Space, and a focused button keeps Space.
- Or bind the keys in the app's own layer stack and send the same messages.

In the browser's fullscreen, the browser takes Escape to leave it; the subscription then leaves the gallery's fullscreen too.

---

## Customizing the view

Every part is a function in `config.ui`. Each default is exported from `@rinn7e/tea-cup-gallery/component`, so an override can wrap or reuse it:

| `ui` field           | Default                         | Argument                                                  |
| -------------------- | ------------------------------- | --------------------------------------------------------- |
| `titleBar`           | `defaultTitleBarView`           | `{ item, index, count, actions, config, dispatch }`       |
| `actions`            | `defaultActionsView`            | `{ item, isFullscreen, config, dispatch }`                |
| `slideButton`        | `defaultSlideButtonView`        | `{ dir, isEnabled, onClick }`                             |
| `carousel`           | `defaultCarouselView`           | `{ thumbnails, config }`                                  |
| `thumbnail`          | `defaultThumbnailView`          | `{ item, kind, isCurrent, attrs, config }`                |
| `counter`            | `defaultCounterView`            | `{ index, count }`                                        |
| `backdrop`           | `defaultBackdropView`           | `{ isFullscreen }`                                        |
| `fullscreenControls` | `defaultFullscreenControlsView` | `{ item, index, count, isShown, link, config, dispatch }` |
| `renderers`          | `defaultRenderers`              | by kind: `RendererArg`                                    |
| `fallbackRenderer`   | `fileRenderer`                  | `RendererArg`                                             |

Mark the root of your own `fullscreenControls` with `data-gallery-content`: it lies over the stage, and a tap on it must show or hide the controls, not count as a tap beside the item (which leaves the fullscreen). Spread `attrs` of a thumbnail on its root element (its id is scrolled into view, its click moves there). The example app has a whole light look in [`app/example-app/src/custom-ui.tsx`](app/example-app/src/custom-ui.tsx).

### Renderers and kinds of your own

A kind is any string; `kindOf` picks it, and `ui.renderers` maps it to a renderer. The built-in kinds (`image`, `video`, `audio`, `pdf`, `text`, `file`) have defaults; a renderer given for one of them replaces it.

```tsx
const ui: Gallery.Ui<Item> = {
  renderers: {
    invite: ({ item }) => (
      <div
        data-gallery-content=''
        className='rounded-xl bg-white p-6 text-black'
      >
        {item.title}
      </div>
    ),
  },
}
```

A renderer gets `{ item, kind, load, slot, isFullscreen, zoomLayer, config, dispatch }` and marks what the gallery must tell apart:

- `data-gallery-content` on the item itself: a tap there does not close the gallery (a tap beside it does).
- `data-gallery-zoom-content` on a zoomable picture, inside an element spread with `zoomLayer` (see `imageRenderer`).
- `data-gallery-no-gesture` on an element that keeps its own gestures.
- `touch-action: pan-y` (`touch-pan-y`) on an element that scrolls (`overflow: auto`, even with nothing to scroll). The gallery's `touch-action: none` stops at a scroll container, so without it the browser takes a swipe over it for its own pan and cancels the swipe; with it, a vertical drag scrolls and a horizontal one moves the gallery.
- If its content zooms or scrolls sideways by itself, it sends `{ _tag: 'LockSwipe', isLocked: true }` while it does.

`slot` is `Prev`, `Current` or `Next`: the neighbours are rendered too, so they come in under the finger. A heavy renderer can show a placeholder in the side slots (the PDF renderer does).

---

## Trackpad

A two-finger swipe on a trackpad (a Mac, an iPad with a trackpad) sends no pointer events, only `wheel` events, which go on for a second or more after the fingers lift (the momentum). `config.trackpadSwipe` picks what such a swipe does:

- `Step` (the default): one gesture, one step. Once the swipe went 60 px mostly across, the gallery slides to the next or previous item, once; the rest of the gesture, its momentum too, does nothing.
- `Follow`: like the Photos app of a Mac, the strip follows the summed `deltaX` of the fingers while they move. When the fingers lift, the gallery decides from the travel and the speed so far, exactly as for a touch release: on past 15 percent of the width or on a flick, else back. The rest of the momentum is ignored, and a new swipe during it starts a new follow.

The browser has no event for the fingers lifting, so in `Follow` the release point is a heuristic: the first event recognised as momentum by the detection of `wheel-gestures` (a steady decay of the deltas), or the end of a gesture without momentum (the fingers stopped before lifting). A release can therefore come a few events after the fingers really lifted, with the strip moved a little further.

In both modes every event of a horizontal swipe is `preventDefault`ed, so the browser never takes it as a history back or forward. A vertical wheel is left to the content (a text scrolls). `ctrlKey` + wheel (a pinch of the trackpad) never swipes: over a picture it zooms the picture, elsewhere it is left alone. A zoomed picture takes the wheel to pan.

## Swipe down to dismiss

With `swipeDownToDismiss` (on by default), a mostly vertical downward drag of a finger, read after the same 10 px slop as a swipe across, moves the current item down with the finger; it shrinks a little and the backdrop fades with the distance. Let go past 15 percent of the height or with a downward flick, it closes the gallery, or in fullscreen leaves the fullscreen; otherwise the item springs back and the backdrop comes back.

It never starts over a zoomed picture (that drag pans), over a text scrolled away from its top (that drag scrolls), or while a renderer locked the swipes (`LockSwipe`). A mouse never does it.

## Fullscreen

`EnterFullscreen` (the action button, or a tap on a picture) always shows the gallery's own fullscreen at once: the title bar and the thumbnails hide and the item takes the whole screen on black (`fixed`, `100dvh`, under the notch with `viewport-fit=cover`). `config.nativeFullscreen` picks whether the gallery also asks the browser for element fullscreen:

- `Auto` (the default): `requestFullscreen` wherever the element has it. On a desktop it hides the browser's own bars, and `Fullscreen.native` follows the browser's answer and its later exit (Esc). In a WebKit app view of iOS 26 it works too, and WebKit then shows its own banner, "<page URL> is in full screen. Swipe down to exit.", and its own swipe down to exit, which leaves its fullscreen (the gallery follows). Where the element has no `requestFullscreen` (iPhone Safari did not have it in our tests), the CSS fullscreen is the whole fullscreen, and Safari's own status bar and toolbar stay, as no page can hide them.
- `Never`: the CSS fullscreen only; `requestFullscreen` is never called. On iOS there is no system banner and no system swipe, only the gallery's own (a swipe down leaves the fullscreen). On a desktop the browser's bars stay.

The trade-off on iOS: `Auto` hides more of the system around the item but brings WebKit's banner and a second swipe down that the app does not control; `Never` keeps the look and the gestures the gallery's own.

A video in its player's own fullscreen sits on top of the gallery, which stays as it is and comes back when the video leaves.

In fullscreen a tap on the item shows or hides the controls (exit, name, counter), which hide again after `controlsHideMs` (hidden, a keyboard still reaches them, and they show while focused), and a tap beside the item leaves the fullscreen (the browser's too), as outside the fullscreen it closes the gallery. A double tap still zooms, a swipe or a pan is never a tap, and keys still work.

### The link of the item

With `showLinkInFullscreen`, the controls show the link of the current item (`item.url`) in a small caption, inside the safe area; it shows and hides with them and follows the item when you swipe. A long link wraps (three lines at most); its text stays selectable, so the whole link can be copied, and it opens in a new tab. An item without a real link says so instead of showing nothing:

| URL                         | Caption (default `linkTexts`)      |
| --------------------------- | ---------------------------------- |
| `https://...`, a path       | the link itself                    |
| `data:image/png;base64,...` | `Embedded image (base64), no link` |
| `blob:...`, or none         | `No link`                          |

The texts are `config.linkTexts` (`embedded({ mediaType, isBase64 })` and `none`), and the caption is the `link` argument of `ui.fullscreenControls` (`ItemLink` draws the default one). This caption is the link of the item; the banner WebKit shows in its own element fullscreen on iOS names the page, is not the gallery's, and cannot be styled or hidden (use `nativeFullscreen: 'Never'` to avoid it).

---

## Example app and tests

```bash
cd app/example-app && pnpm dev          # http://localhost:5185
cd app/example-app-e2e && pnpm test     # Playwright: desktop and touch
pnpm test                               # Vitest: update, gestures, zoom, wheel
```

The example app shows every kind (pictures of many sizes, a video, an audio, a PDF, a text, an unknown file, a picture that fails to load, and a palette drawn by a renderer of the app's own kind), an item embedded as a `data:` URL and one made as a `blob:` URL, a custom look, and every option (wrap around, the trackpad mode, swipe down, the link in fullscreen, both `nativeFullscreen` modes side by side, and the keyboard subscription). Its samples are generated by `app/example-app/scripts/make-samples.sh`. The example imports the built package: run `pnpm build` here after a change.
