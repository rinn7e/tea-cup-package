# Design notes of the gallery

Why `@rinn7e/tea-cup-gallery` is built the way it is. The README says how to use it; this file says what was decided and why, for whoever changes it next.

## 1. What it is

A lightbox: a list of items shown one at a time over the whole page, with a title bar, buttons beside the item, a strip of thumbnails, zoom and a fullscreen. It started as a rewrite of a gallery of an app that kept most of its state in React (`useState`, refs, effects) and had a fullscreen that did not look right on iOS. Nothing of that app is in here; only the list of behaviours it had was kept as a checklist.

The goals, in order:

1. TEA first: every state the gallery can be in is in the `Model` and changes only in `update`.
2. Every touch gesture follows the finger, as a swipe does in a good ebook reader or photo viewer.
3. A fullscreen that covers the screen everywhere, and is kept in sync with the browser.
4. Generic: an `Item` of the app, read through `ItemConfig`, and every view replaceable through `ui`.

## 2. The model

- The items are a zipper (`Entries`: `before`, `current`, `after`), so the current item always exists. Each entry carries its `Load`, the state of what the default renderer loaded for it (an image, a video, a text): it is dropped with the item, and two items can't mix their loads up.
- `Gallery` is `Closed` or `Open { shown }`: the zoom, the stage, the fullscreen and the tap are all inside `Shown`, so a closed gallery has none of them.
- `Stage` is the strip of slots `[previous, current, next]`: `Resting { animate }`, `Dragging` (a finger on the strip), `Dismissing` (a finger dragging the item down), `Sliding { dir, seq }`. `animate` tells a spring back (a transition from where the finger left the strip) from the jump that follows a slide (no transition: the new current item takes the middle slot at once).
- During a slide the current item is still the old one; `targetEntries` gives the one the title, the counter and the thumbnails already show.
- Timers (a slide's fallback, the wait for a double tap, the auto hide of the fullscreen controls) carry a number from `Model.seq`, so a timer of something that was replaced does nothing.
- `Config` is behaviour only (accessors, thresholds, the `ui` views). It is compared by identity (`getConfigEq`): the owner replaces it as a whole when a setting changes.

## 3. Following the finger

A message per pointer move would run `update` and render the owner's whole app 60 to 120 times a second; the drawer measured 18 to 35 ms per move in a heavy app, more than a frame. So the gallery uses the drawer's hybrid (Note [Following the finger] in `component.tsx`):

- The model gets one message when a gesture starts (`SwipeStarted`) and one when it ends, with the facts `update` decides from: `SwipeReleased { dx, velocity, width }`, `ZoomCommitted { zoom }`, `Tapped { target, at, time, geometry }`.
- In between, the listeners of the view write the live position on the elements as CSS custom properties: `--gallery-drag` on the strip, `--gallery-live-zoom` on the zoom layer, with `data-live` to turn the transition off. The model's own style never sets these, so a render during the gesture keeps them.
- When the model took the end of the gesture (a new stage, a new zoom), a layout effect removes them in the same commit, before the paint. The CSS transition then runs from where the finger left the element to where the model puts it: a slide on, or a spring back.
- The press state (where it started, its last moves, which fingers are down) lives in the listeners. It is the gesture's, not the gallery's, and is gone when the finger lifts.

The decisions are pure functions in `gesture.ts` and `zoom.ts`, used by the view and by `update` alike, and tested on their own:

- `decidePress`: after a slop of 10 px a press is a `Swipe` (touch or pen, mostly horizontal), a `Pan` (on a zoomed item; it turns into a swipe only from the item's edge, as in iOS Photos), or `Other` (left to the content: a vertical scroll of a text). A mouse never swipes: it has the buttons and the keys, and a mouse drag pans a zoomed item.
- `followOffset`: the strip moves with the finger, and past an end without wrap around it resists (the curve of iOS's rubber band).
- `decideRelease`: on past 15 percent of the width, or a flick of 0.4 px/ms that way; otherwise back. The speed is the faster of the last 100 ms and the whole swipe (`releaseVelocity`), as the drawer reads a flick.

The slots are absolutely placed at `-100%`, `0` and `100%` of the stage, and the strip moves by `translate3d`, so a slide is a compositor animation.

### Why not `isPrimary`

iOS Safari can mark a lone touch as not primary after a touch it lost track of (one that started while the page loaded). Counting that as a second finger dropped the next press, and with it the next pinch. A press with no gesture under way is always the first finger.

## 4. The trackpad

A two-finger swipe on a trackpad sends only `wheel` events, and after the fingers lift a momentum tail of a second or more. `Config.trackpadSwipe` picks between two behaviours (Note [Trackpad swipes] in `trackpad.ts`), both a pure fold (`foldTrackpad`, `endTrackpad`) that the view runs and the tests drive with wheel sequences:

- `Step`, the default: one gesture, one step, once its summed travel went 60 px mostly across. It is the safe choice: nothing on screen depends on guessing when the fingers lift.
- `Follow`: the strip follows the summed travel of the fingers, as the Photos app of a Mac does, and is released (`SwipeReleased`, the same decision as a touch release) when the fingers lift. The browser has no event for that, so it is a guess: the first event recognised as momentum, or the end of a gesture without momentum. The rest of the momentum is spent.

Knowing where a gesture ends and when its momentum starts is the momentum detection of the MIT library `wheel-gestures`, ported as a pure fold in `wheel-gesture.ts` (Note [Trackpad gestures]). One addition: during momentum, an event only starts a new swipe when it is both larger and faster than the one before. A busy main thread makes the browser merge queued wheel events into one larger event, which is not faster, and that would start a second swipe from the tail of the first. With it, a gesture never steps twice, and a real new swipe during the tail starts a new one.

A wheel gesture is decided at its first event by the view: `ctrlKey` (a pinch of the trackpad) or a zoomed picture zooms or pans the picture, a mostly horizontal one swipes, anything else (a vertical scroll of a text, a ctrl + wheel elsewhere) is left alone. Every event of a swipe, its tail too, is `preventDefault`ed, so the browser never goes back or forward in its history.

## 5. Zoom

The zoom is in the model (`Zoom { scale, x, y }`, scale 1 being the item fitted to the screen), not in a library: a library keeps its state in its own object, and the edge handover from a pan to a swipe needs the zoom and the swipe in the same place. The zoom layer is the size of its slot and the picture is capped by it on both axes, so scale 1 is "fit" from the first paint. Pinch, double tap, ctrl + wheel and pan go through `zoomAround`, `pinchZoom`, `panBy` and `clampZoom`. A pinch may go a little past the limits while the fingers are down, as on iOS; the release clamps it and the layer animates back.

A tap on the picture waits `doubleTapMs` (250 ms) for a second tap before it acts (`Tap.Waiting`, `TapSettled`): the first tap of a double tap must not enter the fullscreen.

## 6. Fullscreen

`Fullscreen` is `Off`, or `On { native, controls }`:

- Entering always shows the gallery's own fullscreen at once: the title bar and the thumbnails hide, the item takes the whole stage on black. That already covers the viewport (`fixed`, `100dvh`), so it is the whole fullscreen where the browser has no element fullscreen (iPhone Safari).
- Where the browser has it and `nativeFullscreen` is `Auto`, the gallery also asks for element fullscreen (`requestFullscreenCmd`). `native` becomes true only when `fullscreenchange` says the gallery is the fullscreen element; a refusal leaves the CSS one.
- The subscription keeps the two in sync: the browser leaving its fullscreen (Esc, a gesture of the OS) leaves the gallery's, and `ExitFullscreen` or closing the gallery leaves the browser's.
- `FullscreenChanged` says where the browser's fullscreen element is: the gallery root (`Root`), something inside it (`Inside`: a video in its player's own fullscreen, on top of the gallery), or elsewhere or none (`Elsewhere`). One boolean could not tell these apart. `Inside` leaves the gallery as it is; it gets its own back when the video leaves.
- A grant that comes after the gallery left its fullscreen (a tap beside the item before the browser answered) is left again at once. In the CSS fullscreen with `Auto`, a browser fullscreen that ends with nothing in it is asked for again (a re-enter during that late exit).
- The controls (exit, name, counter) are hidden at first and shown by a tap on the item, inside the safe area; they hide again after `controlsHideMs`. Hidden, they and the slide buttons stay in the page out of sight, so a keyboard and a screen reader still reach them; they show while the focus is in them. A tap beside the item leaves the fullscreen (`ExitFullscreen`, the browser's fullscreen too), as outside the fullscreen it closes the gallery. Swipes, zoom and keys keep working.
- A tap beside the item acts on its `pointerup`, before the browser sends its `click`; that click is swallowed (Note [The click of a tap beside the item] in `component.tsx`), so on a touch screen it does not land on the page behind a gallery that just closed.
- Nothing is remounted on enter or exit (the title bar and the thumbnails are siblings of the stage), so the current item, its zoom and the scroll of a text stay.
- iPhone Safari keeps its status bar and toolbar over any page; no page can hide them. With `viewport-fit=cover` the gallery paints under the notch and keeps its controls in the safe area.
- `Config.nativeFullscreen` (`Auto`, `Never`) decides whether the browser is asked at all. Element fullscreen is not simply missing on iOS: a WebKit app view of iOS 26 has it, with WebKit's own banner naming the page and its own swipe down to exit. `Never` keeps the look and the gestures the gallery's own, at the cost of the browser's bars on a desktop.
- With `showLinkInFullscreen`, the controls show the item's link (`linkCaptionOf`): a `data:` URL or a `blob:` URL is no link, and the caption says so (`Config.linkTexts`) rather than showing nothing.

## 7. Focus

- The gallery takes the focus on open (`focusGalleryCmd` remembers where it was) and the view gives it back once it stops showing the gallery, whatever ends it: a `Close`, the owner dropping the model, or the view removed while open. The view does it, as the drawer does, because only the view sees the last two.
- When the focused button goes away (the title bar on entering the fullscreen, the controls on leaving it, app controls that turn `inert`), the focus goes to the gallery root, so the keys still reach it (`keepFocusInGallery`).
- On a touch screen the slide buttons are visually hidden (a finger swipes), but a screen reader, which cannot swipe, still finds them, and a keyboard on a tablet shows them while it focuses them.

## 8. Keys

Like the drawer, the gallery listens to no key on its own: which layer a key belongs to is the app's question (an Escape meant for a menu must not close the gallery). It exports the messages (`Close`, `ExitFullscreen`, `Go`, `TogglePlay`) and an opt-in `keyboardSub` for an owner without a layer stack: Escape leaves the fullscreen or closes, Left and Right move, Space plays or pauses the current video or audio.

## 9. Renderers

Each kind has a default renderer, and an app adds kinds of its own with `ui.renderers` (any string is a kind):

- image: fitted and zoomable; a failed load shows the file card;
- video and audio: the browser's own player, swipeable except on the bottom 48 px of a video (its timeline); a step pauses the one it takes away (its element stays in a side slot, `pauseSideMediaCmd`);
- pdf: the browser's viewer in a frame, only in the current slot (a viewer is heavy on a phone). Pointer events never leave a frame, so a swipe over a PDF does not move the gallery; the buttons and the keys do. iPhone Safari shows the first page only, so a bar opens the whole file;
- text: the first `textLimitBytes` of the file, fetched by the gallery when its slot comes on screen; it scrolls up and down by itself (`touch-action: pan-y`), and a horizontal swipe still moves the gallery;
- file: a card with the name, the size and a download, also the fallback of any kind without a renderer.

A renderer marks what the gallery must tell apart: `data-gallery-content` (a tap there does not close), `data-gallery-zoom-content` (the zoomable picture), `data-gallery-no-gesture` (keeps its own gestures). A custom renderer that zooms or scrolls sideways itself sends `LockSwipe`.

## 10. Swipe down to dismiss

A press read as `Dismiss` (touch or pen, mostly downward, `canDismiss`) moves the current item's `data-gallery-dismiss-layer` down with the finger and fades the backdrop layer, like a swipe across moves the strip (Note [Following the finger]): `Stage.Dismissing`, then `DismissReleased { dy, velocity, height }`, which closes the gallery, leaves the fullscreen, or springs back (`isDismiss`: 15 percent of the height or a downward flick).

`canDismiss` is measured at the press: the option is on, no renderer locked the swipes, the item is not zoomed, and no scroller between the finger and the slot is scrolled away from its top. A text scrolls by itself (`touch-action: pan-y`), so a finger moving down from its top would start the browser's bounce and cancel the pointer; the view cancels that `touchmove` (still cancelable before the scroll starts) for a press that may dismiss.

The gallery closes at once on release (no fly-out animation): the item was already on its way down and the backdrop faded.

## 11. Memoized parts

A gesture costs no render (section 3), but every other change of the model did render the whole gallery: three slots with their renderers, the title bar, the controls and one thumbnail per item. The view is now drawn from memoized parts (Note [Memoized parts] in `part.tsx`), each a component `<Name>` with its own `<Name>Props`, an `Eq` of those props, and `<Name>Memo`, as `ComboboxField` / `ComboboxFieldMemo` of `tea-cup-form`:

| Part                 | Props it compares                                       | Renders again when                                               |
| -------------------- | ------------------------------------------------------- | ---------------------------------------------------------------- |
| `Backdrop`           | `isFullscreen`                                          | the fullscreen changes                                           |
| `TitleBar`           | `item`, `index`, `count`                                | the item shown changes                                           |
| `StageSlot`          | `slot`, `entry` (item and load), `isFullscreen`, `zoom` | its own item, load or zoom changes, or it moves to another place |
| `ItemRenderer`       | the same as its slot                                    | the same                                                         |
| `SlideButton`        | `dir`, `isEnabled`                                      | an end is reached or left                                        |
| `Carousel`           | `items`, `currentId`                                    | the items or the current one change                              |
| `Thumbnail`          | `item`, `isCurrent`                                     | it becomes or stops being current                                |
| `Counter`            | `index`, `count`                                        | the item shown changes                                           |
| `FullscreenControls` | `item`, `index`, `count`, `isShown`, `link`             | they show or hide, or the item changes                           |
| `ItemLink`           | `caption`                                               | the item changes                                                 |

The rules:

- A part gets only its slice of the model, never the model, so its `Eq` is exact. Only the current slot gets the zoom; the others get `noZoom`, which never changes.
- Items are compared with `config.itemEq`. The config is compared by identity (`getConfigEq`): it is behaviour, replaced as a whole by the owner and kept as the same object by `update`, so identity is exact where comparing its functions is impossible.
- `dispatch` is never compared. `GalleryComponent` gives the parts one that never changes (`useCallback` over a ref) and always reaches the owner's latest.
- No closure crosses a memo boundary: a part makes its own callbacks (a click of a thumbnail or a slide button) from `dispatch`.
- In fullscreen the slide buttons show with the controls. They stay mounted while hidden (a keyboard and a screen reader still reach them), so showing or hiding the controls renders only the controls.
- The `ui` views are called inside the parts, so an app's own view renders exactly as often as the default one.
- The slots are keyed by their item, so a step moves the slot elements to their new places instead of mounting them again (an image is not decoded again, a video keeps its element).

`tests/render.test.tsx` proves it with a gallery of 30 items and `ui` views that count their calls: a tap waiting for a second one renders nothing, a load renders the slot of that item, a zoom the current slot, the controls only the controls, and a step the title, the counter, the carousel and two thumbnails, then the three slots.

## 12. Not done (yet)

- Swipes over a PDF frame (the frame keeps its pointer events).
- A trackpad pinch in Safari on a Mac: Safari sends its own `gesturestart` and `gesturechange` events, not the ctrl + wheel of the other browsers, so the picture does not zoom there (the double click still does).
