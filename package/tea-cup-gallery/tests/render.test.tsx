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
import { act } from 'react'
import { type Root, createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import * as Gallery from '../src'
import {
  GalleryComponent,
  defaultBackdropView,
  defaultCarouselView,
  defaultCounterView,
  defaultFullscreenControlsView,
  defaultSlideButtonView,
  defaultThumbnailView,
  defaultTitleBarView,
  imageRenderer,
} from '../src/component'
import { type Item, config, geometry, items } from './builder'

// Every `ui` view counts its calls: a view is called once per render of
// the memoized part that holds it, so the counts are the renders of the
// parts (and show an app's own view renders no more than the default)
const renders = new Map<string, number>()
const hit = (key: string) => renders.set(key, (renders.get(key) ?? 0) + 1)
const counted = () => Object.fromEntries(renders)

const countingUi: Gallery.Ui<Item> = {
  backdrop: (arg) => {
    hit('backdrop')
    return defaultBackdropView(arg)
  },
  titleBar: (arg) => {
    hit('titleBar')
    return defaultTitleBarView(arg)
  },
  slideButton: (arg) => {
    hit(`slideButton:${arg.dir}`)
    return defaultSlideButtonView(arg)
  },
  carousel: (arg) => {
    hit('carousel')
    return defaultCarouselView(arg)
  },
  thumbnail: (arg) => {
    hit(`thumbnail:${arg.item.id}`)
    return defaultThumbnailView(arg)
  },
  counter: (arg) => {
    hit('counter')
    return defaultCounterView(arg)
  },
  fullscreenControls: (arg) => {
    hit('fullscreenControls')
    return defaultFullscreenControlsView(arg)
  },
  renderers: {
    image: (arg) => {
      hit(`renderer:${arg.slot}:${arg.item.id}`)
      return imageRenderer(arg)
    },
  },
}

// A gallery of many items
const many = items(...Array.from({ length: 30 }, (_, i) => `i${i}`))

let root: Root
let container: HTMLDivElement
let model: Gallery.Model<Item>

const show = () =>
  act(() => {
    root.render(<GalleryComponent model={model} dispatch={() => undefined} />)
  })

// Runs the message as the owner would, renders, and gives the renders it
// caused
const send = (msg: Gallery.Msg<Item>) => {
  model = Gallery.update(msg, model)[0]
  renders.clear()
  show()
  return counted()
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  model = Gallery.update(
    { _tag: 'Open', items: many, current: many[10] },
    Gallery.defaultModel(config({ ui: countingUi })),
  )[0]
  renders.clear()
  show()
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document.body.innerHTML = ''
})

describe('the memoized parts', () => {
  it('render every part once on open', () => {
    const first = counted()
    expect(first.titleBar).toBe(1)
    expect(first.carousel).toBe(1)
    expect(first.counter).toBe(1)
    expect(first['renderer:Prev:i9']).toBe(1)
    expect(first['renderer:Current:i10']).toBe(1)
    expect(first['renderer:Next:i11']).toBe(1)
    expect(
      Object.keys(first).filter((key) => key.startsWith('thumbnail:')),
    ).toHaveLength(30)
  })

  it('render nothing for a tap waiting for a second one', () => {
    expect(
      send({
        _tag: 'Tapped',
        target: 'Zoomable',
        at: { x: 0, y: 0 },
        time: 0,
        geometry: O.some(geometry),
      }),
    ).toEqual({})
  })

  it('render only the slot of an item that loaded', () => {
    expect(send({ _tag: 'MediaLoaded', id: 'i10' })).toEqual({
      'renderer:Current:i10': 1,
    })
    expect(send({ _tag: 'MediaLoaded', id: 'i11' })).toEqual({
      'renderer:Next:i11': 1,
    })
    // An item off screen renders nothing
    expect(send({ _tag: 'MediaLoaded', id: 'i25' })).toEqual({})
  })

  it('render only the current slot for a zoom', () => {
    expect(
      send({ _tag: 'ZoomCommitted', zoom: { scale: 2, x: 0, y: 0 } }),
    ).toEqual({ 'renderer:Current:i10': 1 })
  })

  it('render the title, the counter and two thumbnails for a step', () => {
    // The slide starts: the title and the thumbnails already show the next
    expect(send({ _tag: 'Go', dir: 'Next' })).toEqual({
      titleBar: 1,
      counter: 1,
      carousel: 1,
      'thumbnail:i10': 1,
      'thumbnail:i11': 1,
    })
    // It ends: the slots move one place, and one comes in; the item that
    // left is gone, and the others are not rendered again
    expect(send({ _tag: 'SlideEnd' })).toEqual({
      'renderer:Prev:i10': 1,
      'renderer:Current:i11': 1,
      'renderer:Next:i12': 1,
    })
  })

  it('keep the slot elements of the items through a step', () => {
    const next = container.ownerDocument.querySelector(
      '[data-gallery-slot="Next"]',
    )
    send({ _tag: 'Go', dir: 'Next' })
    send({ _tag: 'SlideEnd' })
    // The element of the next item is now the current slot, not a new one
    expect(
      container.ownerDocument.querySelector('[data-gallery-slot="Current"]'),
    ).toBe(next)
  })

  it('keep the element of the incoming item with two items wrapping around', () => {
    const two = items('x', 'y')
    for (const dir of ['Next', 'Prev'] as const) {
      model = Gallery.update(
        { _tag: 'Open', items: two, current: two[0] },
        Gallery.defaultModel(config({ ui: countingUi })),
      )[0]
      show()
      const slotOf = (slot: string) =>
        container.ownerDocument.querySelector(`[data-gallery-slot="${slot}"]`)
      send({ _tag: 'Go', dir })
      const incoming = slotOf(dir)
      send({ _tag: 'SlideEnd' })
      expect(slotOf('Current')).toBe(incoming)
    }
  })

  it('render only the controls when they show or hide', () => {
    send({ _tag: 'EnterFullscreen' })
    // The slide buttons stay mounted: only their wrapper shows them
    expect(send({ _tag: 'ShowControls' })).toEqual({
      fullscreenControls: 1,
    })
    expect(send({ _tag: 'ToggleControls' })).toEqual({
      fullscreenControls: 1,
    })
  })

  it('render nothing for a swipe that starts and springs back', () => {
    expect(send({ _tag: 'SwipeStarted' })).toEqual({})
    expect(
      send({ _tag: 'SwipeReleased', dx: -10, velocity: 0, width: 400 }),
    ).toEqual({})
  })
})

describe('the focus', () => {
  const galleryRoot = () =>
    document.querySelector<HTMLElement>('[data-gallery]')

  beforeEach(() => {
    // jsdom has no layout: the open scrolls the strip to its thumbnail
    Element.prototype.scrollIntoView = () => undefined
  })

  it('stays in the gallery when the fullscreen removes the focused toggle', () => {
    document
      .querySelector<HTMLElement>('[data-gallery-fullscreen-toggle]')
      ?.focus()
    send({ _tag: 'EnterFullscreen' })
    expect(document.activeElement).toBe(galleryRoot())
  })

  it('stays in the gallery when leaving the fullscreen removes the exit button', () => {
    send({ _tag: 'EnterFullscreen' })
    send({ _tag: 'ShowControls' })
    document
      .querySelector<HTMLElement>('[data-gallery-exit-fullscreen]')
      ?.focus()
    send({ _tag: 'ExitFullscreen' })
    expect(document.activeElement).toBe(galleryRoot())
  })

  it('keeps the focus on a control when the controls hide', () => {
    send({ _tag: 'EnterFullscreen' })
    send({ _tag: 'ShowControls' })
    const exit = document.querySelector<HTMLElement>(
      '[data-gallery-exit-fullscreen]',
    )
    exit?.focus()
    send({ _tag: 'ToggleControls' })
    // Hidden, they stay for a keyboard: they show while focused
    expect(document.activeElement).toBe(exit)
  })

  it('moves the focus to the gallery when app controls hide as inert', () => {
    const inertUi: Gallery.Ui<Item> = {
      fullscreenControls: (arg) => (
        <div inert={!arg.isShown}>
          <button type='button' data-test-control=''>
            Exit
          </button>
        </div>
      ),
    }
    model = Gallery.update(
      { _tag: 'Open', items: many, current: many[0] },
      Gallery.defaultModel(config({ ui: inertUi })),
    )[0]
    show()
    send({ _tag: 'EnterFullscreen' })
    send({ _tag: 'ShowControls' })
    document.querySelector<HTMLElement>('[data-test-control]')?.focus()
    send({ _tag: 'ToggleControls' })
    expect(document.activeElement).toBe(galleryRoot())
  })

  // Opens the gallery from a button of the page, as a user would
  const openFromButton = async () => {
    model = Gallery.defaultModel(config())
    show()
    const button = document.createElement('button')
    document.body.appendChild(button)
    button.focus()
    const [opened, cmd] = Gallery.update(
      { _tag: 'Open', items: many, current: many[0] },
      Gallery.defaultModel(config()),
    )
    model = opened
    show()
    // The open remembers the focus
    cmd.execute(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 0))
    galleryRoot()?.focus()
    expect(document.activeElement).toBe(galleryRoot())
    return button
  }

  it('goes back to where it was on a close', async () => {
    const button = await openFromButton()
    send({ _tag: 'Close' })
    expect(document.activeElement).toBe(button)
  })

  it('goes back to where it was when the owner drops the gallery', async () => {
    const button = await openFromButton()
    model = Gallery.defaultModel(config())
    show()
    expect(document.activeElement).toBe(button)
  })

  it('goes back to where it was when the view is removed while open', async () => {
    const button = await openFromButton()
    act(() => root.render(<></>))
    await Promise.resolve()
    expect(document.activeElement).toBe(button)
  })
})
