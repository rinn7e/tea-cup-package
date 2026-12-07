// @vitest-environment jsdom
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
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as Gallery from '../src'
import {
  exitFullscreenCmd,
  fetchTextCmd,
  fullscreenElementOf,
  requestFullscreenCmd,
} from '../src/effect'
import * as Util from '../src/util'
import { type Item, item, items, openOn, run } from './builder'

type Text = O.Option<{ text: string; isPartial: boolean }>

// Runs the fetch of a text against `response`, and gives its result
const fetchText = async (response: Response, limit: number): Promise<Text> => {
  vi.stubGlobal('fetch', () => Promise.resolve(response))
  return new Promise((resolve) =>
    fetchTextCmd('/notes.txt', limit, (result) => result).execute(resolve),
  )
}

// A response whose body is read in one go (no stream)
const withoutStream = (text: string): Response =>
  ({
    ok: true,
    body: null,
    arrayBuffer: () => Promise.resolve(new TextEncoder().encode(text).buffer),
    text: () => Promise.resolve(text),
  }) as unknown as Response

// The browser fullscreen API the tests stub, restored after each one, so a
// failed test leaves no stub to the next
const exitFullscreen = document.exitFullscreen

afterEach(() => {
  Reflect.deleteProperty(document, 'fullscreenElement')
  document.exitFullscreen = exitFullscreen
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('fetching a text', () => {
  it('reads the whole text under the limit', async () => {
    expect(await fetchText(new Response('hello'), 100)).toEqual(
      O.some({ text: 'hello', isPartial: false }),
    )
  })

  it('stops at the limit in bytes', async () => {
    expect(await fetchText(new Response('hello world'), 5)).toEqual(
      O.some({ text: 'hello', isPartial: true }),
    )
  })

  it('counts bytes, not characters, without a stream too', async () => {
    // Two bytes per letter: four bytes are two letters
    expect(await fetchText(withoutStream('ééé'), 4)).toEqual(
      O.some({ text: 'éé', isPartial: true }),
    )
    expect(await fetchText(withoutStream('ééé'), 6)).toEqual(
      O.some({ text: 'ééé', isPartial: false }),
    )
  })

  it('drops a character the limit cuts, rather than a broken one', async () => {
    // 'é' is two bytes: a limit of 2 ends inside it
    expect(await fetchText(new Response('aé'), 2)).toEqual(
      O.some({ text: 'a', isPartial: true }),
    )
    expect(await fetchText(withoutStream('aé'), 2)).toEqual(
      O.some({ text: 'a', isPartial: true }),
    )
  })

  it('fails on an error status', async () => {
    expect(await fetchText(new Response('gone', { status: 404 }), 100)).toEqual(
      O.none,
    )
  })
})

describe('the browser fullscreen', () => {
  it('is the root, inside the gallery, or elsewhere', () => {
    const root = document.createElement('div')
    root.id = Util.rootDomId('test')
    const video = document.createElement('video')
    root.appendChild(video)
    const other = document.createElement('div')
    document.body.append(root, other)
    let element: Element | null = null
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => element,
    })
    expect(fullscreenElementOf('test')).toBe('Elsewhere')
    element = root
    expect(fullscreenElementOf('test')).toBe('Root')
    element = video
    expect(fullscreenElementOf('test')).toBe('Inside')
    element = other
    expect(fullscreenElementOf('test')).toBe('Elsewhere')
  })
})

describe('the fullscreen commands, with a video fullscreen in the gallery', () => {
  // A gallery root with a video in its player's own fullscreen
  const videoFullscreen = () => {
    const root = document.createElement('div')
    root.id = Util.rootDomId('test')
    const video = document.createElement('video')
    root.appendChild(video)
    document.body.appendChild(root)
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => video,
    })
    return root
  }

  const runCmd = (cmd: { execute: (d: () => void) => void }) =>
    new Promise((resolve) => {
      cmd.execute(() => undefined)
      setTimeout(resolve, 0)
    })

  it('asks for no fullscreen on top of the video', async () => {
    const root = videoFullscreen()
    const request = vi.fn(() => Promise.resolve())
    root.requestFullscreen = request
    await runCmd(requestFullscreenCmd('test'))
    expect(request).not.toHaveBeenCalled()
  })

  it('leaves it too', async () => {
    videoFullscreen()
    const exit = vi.fn(() => Promise.resolve())
    document.exitFullscreen = exit
    await runCmd(exitFullscreenCmd('test'))
    expect(exit).toHaveBeenCalledOnce()
  })
})

describe('leaving the fullscreen', () => {
  // The strip is not drawn in the fullscreen, so it comes back scrolled to
  // its start: leaving must scroll it to the item the fullscreen ended on
  const stepped = run(
    openOn(items('a', 'b', 'c'), item('a')),
    { _tag: 'EnterFullscreen' },
    { _tag: 'Go', dir: 'Next' },
    { _tag: 'SlideEnd' },
  )

  // Runs the command of `msg` on `model`, with a thumbnail for each item,
  // and gives the ids of the thumbnails it scrolled into view
  const scrolledBy = async (
    model: Gallery.Model<Item>,
    msg: Gallery.Msg<Item>,
  ): Promise<string[]> => {
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => {
      f(0)
      return 0
    })
    const scrolled: string[] = []
    for (const id of ['a', 'b', 'c']) {
      const thumbnail = document.createElement('button')
      thumbnail.id = Util.thumbnailDomId('test', id)
      thumbnail.scrollIntoView = () => {
        scrolled.push(id)
      }
      document.body.appendChild(thumbnail)
    }
    const [, cmd] = Gallery.update(msg, model)
    await new Promise((resolve) => {
      cmd.execute(() => undefined)
      setTimeout(resolve, 0)
    })
    return scrolled
  }

  it('scrolls the strip to the current item on the exit of the gallery', async () => {
    expect(await scrolledBy(stepped, { _tag: 'ExitFullscreen' })).toEqual(['b'])
  })

  it('scrolls the strip on a tap beside the item', async () => {
    const tap: Gallery.Msg<Item> = {
      _tag: 'Tapped',
      target: 'Backdrop',
      at: { x: 10, y: 10 },
      time: 0,
      geometry: O.none,
    }
    expect(await scrolledBy(stepped, tap)).toEqual(['b'])
  })

  it('scrolls the strip when the browser leaves its fullscreen (Esc)', async () => {
    const granted = run(stepped, {
      _tag: 'FullscreenChanged',
      element: 'Root',
    })
    expect(
      await scrolledBy(granted, {
        _tag: 'FullscreenChanged',
        element: 'Elsewhere',
      }),
    ).toEqual(['b'])
  })
})

describe('closing', () => {
  it('leaves the browser fullscreen that shows the gallery', async () => {
    const root = document.createElement('div')
    root.id = Util.rootDomId('test')
    document.body.appendChild(root)
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => root,
    })
    const exit = vi.fn(() => Promise.resolve())
    document.exitFullscreen = exit
    const [, cmd] = Gallery.update(
      { _tag: 'Close' },
      openOn(items('a', 'b'), item('a')),
    )
    await new Promise((resolve) => {
      cmd.execute(() => undefined)
      setTimeout(resolve, 0)
    })
    expect(exit).toHaveBeenCalledOnce()
  })
})
