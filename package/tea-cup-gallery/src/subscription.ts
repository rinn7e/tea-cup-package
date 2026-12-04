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
import { DocumentEvents } from 'react-tea-cup'
import { Sub } from 'tea-cup-fp'

import { fullscreenElementOf } from './effect'
import { type Model, type Msg } from './type'
import { isFullscreen } from './util'

export const documentEvents = new DocumentEvents()

// The browser's fullscreen, kept in sync while the gallery is open: it
// grants or refuses the gallery's request, leaves it on its own (Esc, a
// gesture of the OS), or shows something inside the gallery (a video's own
// fullscreen). It says where the fullscreen element is (`FullscreenElement`).
export const subscriptions = <Item>(model: Model<Item>): Sub<Msg<Item>> => {
  if (model.gallery._tag === 'Open') {
    const id = model.config.id
    return documentEvents.on(
      'fullscreenchange',
      (): Msg<Item> => ({
        _tag: 'FullscreenChanged',
        element: fullscreenElementOf(id),
      }),
    )
  } else {
    return Sub.none<Msg<Item>>()
  }
}

const isWithin = (target: EventTarget | null, selector: string): boolean =>
  target instanceof Element && target.closest(selector) !== null

// Whether a key press belongs to an element that uses Escape itself: a
// field, an app's own content
const usesEscape = (target: EventTarget | null): boolean =>
  isWithin(
    target,
    'input, textarea, select, [contenteditable="true"], [data-gallery-no-gesture]',
  )

// Whether it uses the arrows too: those, and a player (they seek)
const usesArrows = (target: EventTarget | null): boolean =>
  usesEscape(target) || isWithin(target, 'video, audio')

// Whether it uses Space too: those, and a button (Space presses it)
const usesSpace = (target: EventTarget | null): boolean =>
  usesArrows(target) || isWithin(target, 'button')

// A `keydown` listener that decides at once, so its `preventDefault` still
// counts, and sends its message after the event, like `DocumentEvents`
// (whose mapper only runs later, when the browser has already acted on the
// key).
class KeydownSub<Msg> extends Sub<Msg> {
  private readonly decide: (e: KeyboardEvent) => O.Option<Msg>

  constructor(decide: (e: KeyboardEvent) => O.Option<Msg>) {
    super()
    this.decide = decide
  }

  private readonly listener = (e: KeyboardEvent): void => {
    const msg = this.decide(e)
    if (O.isSome(msg)) {
      setTimeout(() => this.dispatch(msg.value))
    } else {
      // Not a key of the gallery
    }
  }

  protected onInit(): void {
    document.addEventListener('keydown', this.listener)
  }

  protected onRelease(): void {
    document.removeEventListener('keydown', this.listener)
  }
}

// The key taken by the gallery: the page does nothing more with it
const take = <Msg>(e: KeyboardEvent, msg: Msg): O.Option<Msg> => {
  e.preventDefault()
  return O.some(msg)
}

// Opt-in keys, for an owner without a layer stack of its own (like the
// drawer, the gallery listens to no key by itself: which layer a key
// belongs to is the app's question). While open: Escape leaves the
// fullscreen, or closes; Left and Right move; Space plays or pauses the
// current video or audio. Batch it with `subscriptions`, or bind the keys
// in the app and send the same messages.
export const keyboardSub = <Item>(model: Model<Item>): Sub<Msg<Item>> => {
  if (model.gallery._tag === 'Open') {
    const shown = model.gallery.shown
    // Space plays or pauses a video or an audio; on anything else it is the
    // page's (it scrolls a PDF or a text)
    const kind = model.config.kindOf(shown.entries.current.item)
    const canPlay = kind === 'video' || kind === 'audio'
    return new KeydownSub((e): O.Option<Msg<Item>> => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) {
        return O.none
      } else if (e.key === 'Escape' && !usesEscape(e.target)) {
        return take(
          e,
          isFullscreen(shown) ? { _tag: 'ExitFullscreen' } : { _tag: 'Close' },
        )
      } else if (e.key === 'ArrowLeft' && !usesArrows(e.target)) {
        return take(e, { _tag: 'Go', dir: 'Prev' })
      } else if (e.key === 'ArrowRight' && !usesArrows(e.target)) {
        return take(e, { _tag: 'Go', dir: 'Next' })
      } else if (e.key === ' ' && canPlay && !usesSpace(e.target)) {
        return take(e, { _tag: 'TogglePlay' })
      } else {
        return O.none
      }
    })
  } else {
    return Sub.none<Msg<Item>>()
  }
}
