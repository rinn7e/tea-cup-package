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
import { cmdFromPromise, performIO_ } from '@rinn7e/tea-cup-prelude'
import * as O from 'fp-ts/Option'
import { type Cmd } from 'tea-cup-fp'

import { type FullscreenElement } from './type'
import { rootDomId, thumbnailDomId } from './util'

type NoOp = { _tag: 'NoOp' }

// Fullscreen
// ---------------------------------

// The standard API only: Safari has it since 16.4 (macOS and iPadOS). On
// an iPhone it depends on the WebKit view: element fullscreen works in a
// WebKit app view of iOS 26 (WebKit then shows its own banner "<page URL>
// is in full screen. Swipe down to exit." and its own swipe down to exit),
// and may be missing in Safari. `Config.nativeFullscreen` (`Never`) keeps
// the gallery from asking at all.

// Where the browser's fullscreen element is, for this gallery
export const fullscreenElementOf = (id: string): FullscreenElement => {
  const element = document.fullscreenElement
  const root = document.getElementById(rootDomId(id))
  if (element === null || root === null) {
    return 'Elsewhere'
  } else if (element === root) {
    return 'Root'
  } else if (root.contains(element)) {
    return 'Inside'
  } else {
    return 'Elsewhere'
  }
}

// Asks the browser to show the gallery fullscreen. Where it can't (no
// `requestFullscreen` on the element) or refuses, nothing happens: the
// gallery's CSS fullscreen already covers the viewport, and
// `fullscreenchange` reports a success.
export const requestFullscreenCmd = (id: string): Cmd<NoOp> =>
  cmdFromPromise(
    async () => {
      const element = document.getElementById(rootDomId(id))
      if (element === null || fullscreenElementOf(id) !== 'Elsewhere') {
        // Gone, or fullscreen already (itself or a video inside it)
      } else if (typeof element.requestFullscreen === 'function') {
        await element.requestFullscreen({ navigationUI: 'hide' })
      } else {
        // No element fullscreen: the CSS one stays
      }
    },
    (): NoOp => ({ _tag: 'NoOp' }),
  )

// Leaves the browser's fullscreen, if it shows this gallery or something
// inside it
export const exitFullscreenCmd = (id: string): Cmd<NoOp> =>
  cmdFromPromise(
    async () => {
      if (
        fullscreenElementOf(id) !== 'Elsewhere' &&
        typeof document.exitFullscreen === 'function'
      ) {
        await document.exitFullscreen()
      } else {
        // Not ours, or not fullscreen: leave it
      }
    },
    (): NoOp => ({ _tag: 'NoOp' }),
  )

// Focus
// ---------------------------------

// Element focused before each gallery opened, keyed by `Config.id`
const previousFocus = new Map<string, HTMLElement>()

// Remembers the focus, then moves it to the gallery once it is painted
export const focusGalleryCmd = (id: string): Cmd<NoOp> =>
  performIO_(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) {
      previousFocus.set(id, active)
    } else {
      previousFocus.delete(id)
    }
    requestAnimationFrame(() => {
      document.getElementById(rootDomId(id))?.focus({ preventScroll: true })
    })
  })

// The view stopped showing the gallery (it closed, its owner replaced the
// model, or the view was removed): gives the focus back, unless it moved on
// (e.g. to a dialog opened since). Giving it back twice is a no-op.
export const restoreFocus = (id: string): void => {
  const element = previousFocus.get(id)
  previousFocus.delete(id)
  if (element !== undefined && element.isConnected && isFocusLeftBehind(id)) {
    element.focus({ preventScroll: true })
  } else {
    // Nothing to give it back to, or it is elsewhere now
  }
}

// The focus is on nothing, or still in the gallery
const isFocusLeftBehind = (id: string): boolean => {
  const active = document.activeElement
  return (
    active === null ||
    active === document.body ||
    document.getElementById(rootDomId(id))?.contains(active) === true
  )
}

// The focused control went away with the part that held it (the title bar
// on entering the fullscreen, the controls on leaving it) or turned
// `inert` (app controls that hide so): the focus goes to the gallery, so
// the keys still reach it
export const keepFocusInGallery = (id: string): void => {
  const active = document.activeElement
  if (
    active === null ||
    active === document.body ||
    active.closest('[inert]') !== null
  ) {
    document.getElementById(rootDomId(id))?.focus({ preventScroll: true })
  } else {
    // Still on a control, or outside the gallery
  }
}

// Thumbnails
// ---------------------------------

// Scrolls the thumbnail of the current item into the middle of the strip,
// after the render that shows it
export const scrollThumbnailCmd = (
  id: string,
  itemId: string,
  behavior: ScrollBehavior,
): Cmd<NoOp> =>
  performIO_(() => {
    requestAnimationFrame(() => {
      document
        .getElementById(thumbnailDomId(id, itemId))
        ?.scrollIntoView({ behavior, block: 'nearest', inline: 'center' })
    })
  })

// Media
// ---------------------------------

// Pauses the video or audio of the side slots, once the render that moved
// the current item there is painted: a slot keeps its element through a
// step, so a video played there would go on beside the new item
export const pauseSideMediaCmd = (id: string): Cmd<NoOp> =>
  performIO_(() => {
    requestAnimationFrame(() => {
      document
        .getElementById(rootDomId(id))
        ?.querySelectorAll<HTMLMediaElement>(
          '[data-gallery-slot="Prev"] :is(video, audio), [data-gallery-slot="Next"] :is(video, audio)',
        )
        .forEach((media) => media.pause())
    })
  })

// Plays or pauses the video or audio of the current slot
export const togglePlayCmd = (id: string): Cmd<NoOp> =>
  performIO_(() => {
    const media = document
      .getElementById(rootDomId(id))
      ?.querySelector<HTMLMediaElement>(
        '[data-gallery-slot="Current"] video, [data-gallery-slot="Current"] audio',
      )
    if (media === null || media === undefined) {
      // Nothing playable on screen
    } else if (media.paused) {
      void media.play().catch(() => undefined)
    } else {
      media.pause()
    }
  })

// Text
// ---------------------------------

// Reads at most `limit` bytes of a text file, as UTF-8
const readTextPrefix = async (
  url: string,
  limit: number,
): Promise<{ text: string; isPartial: boolean }> => {
  const controller = new AbortController()
  const response = await fetch(url, { signal: controller.signal })
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`)
  } else if (response.body === null) {
    // No stream to stop early: the whole body, cut at the same byte limit
    const bytes = new Uint8Array(await response.arrayBuffer())
    const isPartial = bytes.byteLength > limit
    // Cut: a character the limit splits stays in the decoder, not flushed
    // as a broken one
    return {
      text: new TextDecoder().decode(bytes.subarray(0, limit), {
        stream: isPartial,
      }),
      isPartial,
    }
  } else {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    let read = 0
    let isPartial = false
    let isDone = false
    while (!isDone) {
      const chunk = await reader.read()
      if (chunk.done) {
        isDone = true
      } else if (read + chunk.value.byteLength > limit) {
        // A character the limit splits stays in the decoder: it is never
        // flushed, so no broken character ends the text
        text += decoder.decode(chunk.value.subarray(0, limit - read), {
          stream: true,
        })
        isPartial = true
        isDone = true
        controller.abort()
      } else {
        text += decoder.decode(chunk.value, { stream: true })
        read += chunk.value.byteLength
      }
    }
    return { text: isPartial ? text : text + decoder.decode(), isPartial }
  }
}

export const fetchTextCmd = <Msg>(
  url: string,
  limit: number,
  toMsg: (result: O.Option<{ text: string; isPartial: boolean }>) => Msg,
): Cmd<Msg> =>
  cmdFromPromise(
    () => readTextPrefix(url, limit),
    (result) => toMsg(result.tag === 'Ok' ? O.some(result.value) : O.none),
  )
