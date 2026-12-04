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
import { afterEach, describe, expect, it } from 'vitest'

import * as Gallery from '../src'
import { type Item, item, items, openOn, run } from './builder'

const abc = items('a', 'b', 'c')

let release = (): void => undefined

afterEach(() => {
  release()
  document.body.innerHTML = ''
})

// Listens with `keyboardSub` for the model, and gives the messages of the
// keys pressed on `target`
const keysOn = (
  model: Gallery.Model<Item>,
  target: EventTarget = document.body,
) => {
  const sent: Gallery.Msg<Item>[] = []
  const sub = Gallery.keyboardSub(model)
  sub.init((msg) => sent.push(msg))
  release = () => sub.release()
  return async (key: string, init: KeyboardEventInit = {}) => {
    sent.length = 0
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    })
    // Taken while the browser still handles the event, not later
    const isTaken = !target.dispatchEvent(event)
    // The message comes after the event, like every document event
    await new Promise((resolve) => setTimeout(resolve, 0))
    return { msgs: sent.filter((msg) => msg._tag !== 'NoOp'), isTaken }
  }
}

describe('keyboardSub', () => {
  it('moves with the arrows and closes with Escape, taking the keys', async () => {
    const press = keysOn(openOn(abc, item('a')))
    expect(await press('ArrowRight')).toEqual({
      msgs: [{ _tag: 'Go', dir: 'Next' }],
      isTaken: true,
    })
    expect(await press('ArrowLeft')).toEqual({
      msgs: [{ _tag: 'Go', dir: 'Prev' }],
      isTaken: true,
    })
    expect(await press('Escape')).toEqual({
      msgs: [{ _tag: 'Close' }],
      isTaken: true,
    })
  })

  it('leaves the fullscreen with Escape, before closing', async () => {
    const fullscreen = run(openOn(abc, item('a')), {
      _tag: 'EnterFullscreen',
    })
    expect((await keysOn(fullscreen)('Escape')).msgs).toEqual([
      { _tag: 'ExitFullscreen' },
    ])
  })

  it('leaves a key with a modifier, or one already taken, to the page', async () => {
    const press = keysOn(openOn(abc, item('a')))
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) {
      expect(await press('ArrowRight', { [modifier]: true })).toEqual({
        msgs: [],
        isTaken: false,
      })
    }
    const taken = (e: Event) => e.preventDefault()
    document.body.addEventListener('keydown', taken, { capture: true })
    expect((await press('ArrowRight')).msgs).toEqual([])
    document.body.removeEventListener('keydown', taken, { capture: true })
  })

  it('leaves Space to the page for an item that does not play', async () => {
    // A picture, a PDF, a text: Space scrolls what has the focus
    expect(await keysOn(openOn(abc, item('a')))(' ')).toEqual({
      msgs: [],
      isTaken: false,
    })
  })

  it('plays with Space, except in a field', async () => {
    const clips = [item('v', 'video/mp4'), item('s', 'audio/mpeg')]
    expect(await keysOn(openOn(clips, clips[0]))(' ')).toEqual({
      msgs: [{ _tag: 'TogglePlay' }],
      isTaken: true,
    })
    release()
    const field = document.createElement('input')
    document.body.appendChild(field)
    expect(await keysOn(openOn(clips, clips[0]), field)(' ')).toEqual({
      msgs: [],
      isTaken: false,
    })
  })

  it('leaves the arrows and Escape to a field in the gallery', async () => {
    for (const tag of ['input', 'select']) {
      release()
      const element = document.createElement(tag)
      document.body.appendChild(element)
      const press = keysOn(openOn(abc, item('a')), element)
      for (const key of ['ArrowLeft', 'ArrowRight', 'Escape']) {
        expect(await press(key)).toEqual({ msgs: [], isTaken: false })
      }
    }
  })

  it('closes with Escape from a focused player, which has no use for it', async () => {
    const video = document.createElement('video')
    document.body.appendChild(video)
    const press = keysOn(openOn(abc, item('a')), video)
    expect(await press('Escape')).toEqual({
      msgs: [{ _tag: 'Close' }],
      isTaken: true,
    })
    // Its arrows seek, its Space plays: the player keeps them
    expect(await press('ArrowRight')).toEqual({ msgs: [], isTaken: false })
  })

  it('still moves from a focused button of the gallery', async () => {
    const button = document.createElement('button')
    document.body.appendChild(button)
    expect(await keysOn(openOn(abc, item('a')), button)('ArrowRight')).toEqual({
      msgs: [{ _tag: 'Go', dir: 'Next' }],
      isTaken: true,
    })
    release()
    expect(await keysOn(openOn(abc, item('a')), button)(' ')).toEqual({
      msgs: [],
      isTaken: false,
    })
  })

  it('listens to nothing while closed', async () => {
    const closed = Gallery.defaultModel(openOn(abc, item('a')).config)
    expect(await keysOn(closed)('Escape')).toEqual({
      msgs: [],
      isTaken: false,
    })
  })
})
