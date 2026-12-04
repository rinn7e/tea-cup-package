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
import { describe, expect, it } from 'vitest'

import * as Gallery from '../src'
import * as Zoom from '../src/zoom'
import {
  type Item,
  currentId,
  geometry,
  item,
  items,
  openOn,
  run,
  shownOf,
} from './builder'

const abc = items('a', 'b', 'c')

const release = (dx: number, velocity = 0): Gallery.Msg<never> => ({
  _tag: 'SwipeReleased',
  dx,
  velocity,
  width: 400,
})

const slideTo = (model: Gallery.Model<{ id: string; mime: string }>) =>
  run(model, { _tag: 'SlideEnd' })

describe('Open and Close', () => {
  it('opens on the given item among the items', () => {
    const model = openOn(abc, item('b'))
    const shown = shownOf(model)
    expect(shown.entries.before.map((e) => e.item.id)).toEqual(['a'])
    expect(currentId(model)).toBe('b')
    expect(shown.entries.after.map((e) => e.item.id)).toEqual(['c'])
    expect(shown.stage).toEqual({
      _tag: 'Resting',
      animate: false,
      tap: { _tag: 'None' },
    })
    expect(shown.fullscreen).toEqual({ _tag: 'Off' })
  })

  it('puts an item that is not among the items first', () => {
    const model = openOn(abc, item('z'))
    const shown = shownOf(model)
    expect(currentId(model)).toBe('z')
    expect(shown.entries.before).toEqual([])
    expect(shown.entries.after.map((e) => e.item.id)).toEqual(['a', 'b', 'c'])
  })

  it('opened again with new items, keeps the fullscreen', () => {
    const fullscreen = run(openOn(abc, item('a')), { _tag: 'EnterFullscreen' })
    const model = run(fullscreen, {
      _tag: 'Open',
      items: items('a', 'b', 'c', 'd'),
      current: item('d'),
    })
    expect(currentId(model)).toBe('d')
    expect(shownOf(model).fullscreen).toEqual(shownOf(fullscreen).fullscreen)
  })

  it('closes, dropping everything of the open gallery', () => {
    const model = run(openOn(abc, item('a')), { _tag: 'Close' })
    expect(model.gallery).toEqual({ _tag: 'Closed' })
    expect(Gallery.isOpen(model)).toBe(false)
  })

  it('ignores messages while closed', () => {
    const model = Gallery.defaultModel(openOn(abc, item('a')).config)
    expect(run(model, { _tag: 'Go', dir: 'Next' })).toEqual(model)
  })
})

describe('Go', () => {
  it('slides to the next item, which is current once the slide ends', () => {
    const sliding = run(openOn(abc, item('a')), { _tag: 'Go', dir: 'Next' })
    expect(shownOf(sliding).stage).toMatchObject({
      _tag: 'Sliding',
      dir: 'Next',
    })
    // Still the old one until the strip arrived; the title shows the target
    expect(currentId(sliding)).toBe('a')
    expect(
      Gallery.targetEntries(sliding.config, shownOf(sliding)).current.item.id,
    ).toBe('b')
    const done = slideTo(sliding)
    expect(currentId(done)).toBe('b')
    expect(shownOf(done).stage).toEqual({
      _tag: 'Resting',
      animate: false,
      tap: { _tag: 'None' },
    })
  })

  it('wraps around past the ends', () => {
    const model = slideTo(
      run(openOn(abc, item('a')), { _tag: 'Go', dir: 'Prev' }),
    )
    expect(currentId(model)).toBe('c')
  })

  it('stays at an end without wrap around', () => {
    const model = run(openOn(abc, item('c'), { wrapAround: false }), {
      _tag: 'Go',
      dir: 'Next',
    })
    expect(shownOf(model).stage._tag).toBe('Resting')
    expect(currentId(model)).toBe('c')
  })

  it('does not move a single item', () => {
    const model = run(openOn([item('a')], item('a')), {
      _tag: 'Go',
      dir: 'Next',
    })
    expect(shownOf(model).stage._tag).toBe('Resting')
  })

  it('pressed again mid-slide, ends that slide and jumps one more', () => {
    const model = run(
      openOn(items('a', 'b', 'c', 'd'), item('a')),
      { _tag: 'Go', dir: 'Next' },
      { _tag: 'Go', dir: 'Next' },
    )
    expect(currentId(model)).toBe('c')
    expect(shownOf(model).stage).toEqual({
      _tag: 'Resting',
      animate: false,
      tap: { _tag: 'None' },
    })
  })

  it('ignores the timeout of an earlier slide', () => {
    const sliding = run(openOn(abc, item('a')), { _tag: 'Go', dir: 'Next' })
    const seq = (shownOf(sliding).stage as { seq: number }).seq
    expect(
      currentId(run(sliding, { _tag: 'SlideTimeout', seq: seq - 1 })),
    ).toBe('a')
    expect(currentId(run(sliding, { _tag: 'SlideTimeout', seq }))).toBe('b')
  })

  it('jumps to a thumbnail at once', () => {
    const model = run(openOn(abc, item('a')), { _tag: 'GoTo', id: 'c' })
    expect(currentId(model)).toBe('c')
    expect(shownOf(model).stage).toEqual({
      _tag: 'Resting',
      animate: false,
      tap: { _tag: 'None' },
    })
  })
})

describe('Swipe', () => {
  const dragging = run(openOn(abc, item('b')), { _tag: 'SwipeStarted' })

  it('follows the finger while dragging', () => {
    expect(shownOf(dragging).stage).toEqual({ _tag: 'Dragging' })
  })

  it('moves on past 15 percent of the width', () => {
    const model = run(dragging, release(-61))
    expect(shownOf(model).stage).toMatchObject({ _tag: 'Sliding', dir: 'Next' })
    expect(currentId(slideTo(model))).toBe('c')
  })

  it('springs back under 15 percent', () => {
    const model = run(dragging, release(-59))
    expect(shownOf(model).stage).toEqual({
      _tag: 'Resting',
      animate: true,
      tap: { _tag: 'None' },
    })
    expect(currentId(model)).toBe('b')
  })

  it('moves on with a flick, however short', () => {
    const model = run(dragging, release(20, 0.5))
    expect(shownOf(model).stage).toMatchObject({ _tag: 'Sliding', dir: 'Prev' })
  })

  it('springs back past an end without wrap around', () => {
    const model = run(
      openOn(abc, item('a'), { wrapAround: false }),
      { _tag: 'SwipeStarted' },
      release(200, 1),
    )
    expect(shownOf(model).stage).toEqual({
      _tag: 'Resting',
      animate: true,
      tap: { _tag: 'None' },
    })
  })

  it('keeps a swipe under the finger when new items come in', () => {
    const model = run(
      dragging,
      { _tag: 'Open', items: items('x', 'b', 'y'), current: item('b') },
      release(-100),
    )
    expect(shownOf(model).stage).toMatchObject({ _tag: 'Sliding', dir: 'Next' })
    expect(currentId(run(model, { _tag: 'SlideEnd' }))).toBe('y')
  })

  it('keeps a swipe down under the finger when new items come in', () => {
    const model = run(
      openOn(abc, item('b')),
      { _tag: 'DismissStarted' },
      { _tag: 'Open', items: items('x', 'b', 'y'), current: item('b') },
    )
    expect(shownOf(model).stage).toEqual({ _tag: 'Dismissing' })
  })

  it('springs back when the browser takes the gesture', () => {
    const model = run(dragging, { _tag: 'SwipeCancelled' })
    expect(shownOf(model).stage).toEqual({
      _tag: 'Resting',
      animate: true,
      tap: { _tag: 'None' },
    })
  })

  it('started mid-slide, ends the slide first', () => {
    const model = run(
      openOn(abc, item('a')),
      { _tag: 'Go', dir: 'Next' },
      { _tag: 'SwipeStarted' },
    )
    expect(currentId(model)).toBe('b')
    expect(shownOf(model).stage).toEqual({ _tag: 'Dragging' })
  })

  it('ignores the buttons while a finger holds the strip', () => {
    const dragging = run(openOn(abc, item('b')), { _tag: 'SwipeStarted' })
    expect(run(dragging, { _tag: 'Go', dir: 'Next' })).toEqual(dragging)
    expect(run(dragging, { _tag: 'DismissStarted' })).toEqual(dragging)
  })

  it('ignores a release without a swipe', () => {
    const model = openOn(abc, item('a'))
    expect(run(model, release(-300))).toEqual(model)
  })
})

describe('Zoom', () => {
  const zoomed = run(openOn(abc, item('a')), {
    _tag: 'ZoomCommitted',
    zoom: { scale: 2, x: 10, y: 0 },
  })

  it('keeps a committed zoom', () => {
    expect(shownOf(zoomed).zoom).toEqual({ scale: 2, x: 10, y: 0 })
  })

  it('resets the zoom with the current item', () => {
    const model = slideTo(run(zoomed, { _tag: 'Go', dir: 'Next' }))
    expect(shownOf(model).zoom).toEqual(Zoom.noZoom)
  })

  it('locks the swipe for a renderer until the item changes', () => {
    const locked = run(openOn(abc, item('a')), {
      _tag: 'LockSwipe',
      isLocked: true,
    })
    expect(shownOf(locked).isSwipeLocked).toBe(true)
    expect(shownOf(run(locked, { _tag: 'GoTo', id: 'b' })).isSwipeLocked).toBe(
      false,
    )
  })
})

describe('Taps', () => {
  // The tap waiting at rest
  const tapOf = (shown: Gallery.Shown<{ id: string; mime: string }>) =>
    shown.stage._tag === 'Resting' ? shown.stage.tap : { _tag: 'NotResting' }

  const tap = (
    target: Gallery.TapTarget,
    time: number,
    at = { x: 0, y: 0 },
  ): Gallery.Msg<never> => ({
    _tag: 'Tapped',
    target,
    at,
    time,
    geometry: O.some(geometry),
  })

  it('drops a tap waiting for a second one when a finger starts a gesture', () => {
    const waiting = run(openOn(abc, item('b')), tap('Zoomable', 0))
    const token = waiting.seq
    // A swipe: the late settle must not enter the fullscreen under the
    // finger
    const swiped = run(
      waiting,
      { _tag: 'SwipeStarted' },
      { _tag: 'TapSettled', token },
    )
    expect(shownOf(swiped).fullscreen).toEqual({ _tag: 'Off' })
    // A swipe down: it still closes the gallery
    const dismissed = run(
      waiting,
      { _tag: 'DismissStarted' },
      { _tag: 'TapSettled', token },
      { _tag: 'DismissReleased', dy: 400, velocity: 0, height: 800 },
    )
    expect(Gallery.isOpen(dismissed)).toBe(false)
  })

  it('ignores a tap while the strip slides or a finger holds it', () => {
    // The item sliding in sits in an inert side slot: a tap on it lands on
    // the strip, read as beside the item
    const sliding = run(openOn(abc, item('a')), { _tag: 'Go', dir: 'Next' })
    expect(run(sliding, tap('Backdrop', 0)).gallery._tag).toBe('Open')
    const fullscreen = run(
      openOn(abc, item('a')),
      { _tag: 'EnterFullscreen' },
      { _tag: 'Go', dir: 'Next' },
    )
    expect(shownOf(run(fullscreen, tap('Backdrop', 0))).fullscreen._tag).toBe(
      'On',
    )
    const dismissing = run(openOn(abc, item('a')), { _tag: 'DismissStarted' })
    expect(run(dismissing, tap('Zoomable', 0))).toEqual(dismissing)
  })

  it('closes on a tap beside the item', () => {
    expect(run(openOn(abc, item('a')), tap('Backdrop', 0)).gallery._tag).toBe(
      'Closed',
    )
  })

  it('waits for a second tap before a tap on the picture acts', () => {
    const waiting = run(openOn(abc, item('a')), tap('Zoomable', 100))
    const shown = shownOf(waiting)
    expect(tapOf(shown)._tag).toBe('Waiting')
    expect(shown.fullscreen._tag).toBe('Off')
    const token = (tapOf(shown) as { token: number }).token
    const settled = run(waiting, { _tag: 'TapSettled', token })
    expect(shownOf(settled).fullscreen).toEqual({
      _tag: 'On',
      native: false,
      controls: { _tag: 'Hidden' },
    })
  })

  it('zooms on a double tap, which never enters the fullscreen', () => {
    const first = run(openOn(abc, item('a')), tap('Zoomable', 100))
    const token = (tapOf(shownOf(first)) as { token: number }).token
    const second = run(first, tap('Zoomable', 300, { x: 20, y: 0 }))
    expect(shownOf(second).zoom.scale).toBe(2.5)
    expect(tapOf(shownOf(second))).toEqual({ _tag: 'None' })
    const late = run(second, { _tag: 'TapSettled', token })
    expect(shownOf(late).fullscreen._tag).toBe('Off')
    // A double tap again zooms back out
    const out = run(late, tap('Zoomable', 1000), tap('Zoomable', 1100))
    expect(shownOf(out).zoom).toEqual(Zoom.noZoom)
  })

  it('takes two slow taps as two taps', () => {
    const model = run(
      openOn(abc, item('a')),
      tap('Zoomable', 100),
      tap('Zoomable', 600),
    )
    expect(shownOf(model).zoom).toEqual(Zoom.noZoom)
    expect(tapOf(shownOf(model))._tag).toBe('Waiting')
  })

  it('in fullscreen, a tap on the item shows and hides the controls', () => {
    const fullscreen = run(openOn(abc, item('a')), { _tag: 'EnterFullscreen' })
    const shownControls = run(fullscreen, tap('Content', 0))
    expect(shownOf(shownControls).fullscreen).toMatchObject({
      controls: { _tag: 'Shown' },
    })
    const hidden = run(shownControls, tap('Content', 500))
    expect(shownOf(hidden).fullscreen).toMatchObject({
      controls: { _tag: 'Hidden' },
    })
    // A single tap on the picture, once no second tap came
    const waiting = run(hidden, tap('Zoomable', 1000))
    const token = (tapOf(shownOf(waiting)) as { token: number }).token
    expect(
      shownOf(run(waiting, { _tag: 'TapSettled', token })).fullscreen,
    ).toMatchObject({ _tag: 'On', controls: { _tag: 'Shown' } })
  })

  it('in fullscreen, a tap beside the item leaves the fullscreen', () => {
    const model = run(
      openOn(abc, item('b')),
      { _tag: 'EnterFullscreen' },
      { _tag: 'FullscreenChanged', element: 'Root' },
      { _tag: 'ShowControls' },
      tap('Backdrop', 0),
    )
    expect(model.gallery._tag).toBe('Open')
    expect(shownOf(model).fullscreen).toEqual({ _tag: 'Off' })
    expect(currentId(model)).toBe('b')
  })
})

describe('Fullscreen', () => {
  const entered = run(openOn(abc, item('a')), { _tag: 'EnterFullscreen' })

  it('enters as CSS fullscreen until the browser grants its own', () => {
    expect(shownOf(entered).fullscreen).toMatchObject({
      _tag: 'On',
      native: false,
    })
    const granted = run(entered, { _tag: 'FullscreenChanged', element: 'Root' })
    expect(shownOf(granted).fullscreen).toMatchObject({
      _tag: 'On',
      native: true,
    })
  })

  it('stays out when the browser grants a fullscreen left before', () => {
    // Left (a tap beside the item, a swipe down) before the browser's
    // answer: the grant that comes after must not bring it back
    const model = run(
      entered,
      { _tag: 'ExitFullscreen' },
      { _tag: 'FullscreenChanged', element: 'Root' },
    )
    expect(shownOf(model).fullscreen).toEqual({ _tag: 'Off' })
    // And asks the browser to leave its fullscreen again
    const left = run(entered, { _tag: 'ExitFullscreen' })
    const [, cmd] = Gallery.update(
      { _tag: 'FullscreenChanged', element: 'Root' },
      left,
    )
    expect(cmd).not.toEqual(Gallery.update({ _tag: 'NoOp' }, left)[1])
  })

  it('leaves when the browser leaves its fullscreen', () => {
    const left = run(
      entered,
      { _tag: 'FullscreenChanged', element: 'Root' },
      { _tag: 'FullscreenChanged', element: 'Elsewhere' },
    )
    expect(shownOf(left).fullscreen).toEqual({ _tag: 'Off' })
  })

  it('stays as it is while a video inside it is fullscreen', () => {
    const inside: Gallery.Msg<never> = {
      _tag: 'FullscreenChanged',
      element: 'Inside',
    }
    // Out of the fullscreen: the video's own fullscreen stays, nothing asks
    // the browser to leave it
    const out = openOn(abc, item('a'))
    const [outAfter, outCmd] = Gallery.update(inside, out)
    expect(outAfter).toEqual(out)
    expect(outCmd).toEqual(Gallery.update({ _tag: 'NoOp' }, out)[1])
    // In the CSS fullscreen only: it is not marked as the browser's, and
    // stays when the video leaves
    const css = run(
      openOn(abc, item('a'), { nativeFullscreen: 'Never' }),
      { _tag: 'EnterFullscreen' },
      inside,
      { _tag: 'FullscreenChanged', element: 'Elsewhere' },
    )
    expect(shownOf(css).fullscreen).toMatchObject({ _tag: 'On', native: false })
    // In the browser's fullscreen: it comes back to the gallery
    const native = run(
      entered,
      { _tag: 'FullscreenChanged', element: 'Root' },
      inside,
      { _tag: 'FullscreenChanged', element: 'Root' },
    )
    expect(shownOf(native).fullscreen).toMatchObject({
      _tag: 'On',
      native: true,
    })
  })

  it('asks again when a late exit took the fullscreen of a re-enter', () => {
    // Entered again while the exit of a late grant was under way: the
    // request saw the fullscreen still there, then the exit landed
    const noOpOf = (model: Gallery.Model<Item>) =>
      Gallery.update({ _tag: 'NoOp' }, model)[1]
    const [, auto] = Gallery.update(
      { _tag: 'FullscreenChanged', element: 'Elsewhere' },
      entered,
    )
    expect(auto).not.toEqual(noOpOf(entered))
    const never = run(openOn(abc, item('a'), { nativeFullscreen: 'Never' }), {
      _tag: 'EnterFullscreen',
    })
    const [, cmd] = Gallery.update(
      { _tag: 'FullscreenChanged', element: 'Elsewhere' },
      never,
    )
    expect(cmd).toEqual(noOpOf(never))
  })

  it('stays in CSS fullscreen where the browser has none', () => {
    const model = run(entered, {
      _tag: 'FullscreenChanged',
      element: 'Elsewhere',
    })
    expect(shownOf(model).fullscreen).toMatchObject({
      _tag: 'On',
      native: false,
    })
  })

  it('exits with the message, keeping the item and the zoom', () => {
    const zoom = { scale: 2, x: 0, y: 0 }
    const model = run(
      entered,
      { _tag: 'ZoomCommitted', zoom },
      { _tag: 'ExitFullscreen' },
    )
    expect(shownOf(model).fullscreen).toEqual({ _tag: 'Off' })
    expect(shownOf(model).zoom).toEqual(zoom)
    expect(currentId(model)).toBe('a')
  })

  it('hides the controls only on the timer of their last showing', () => {
    const first = run(entered, { _tag: 'ShowControls' })
    const firstToken = (
      shownOf(first).fullscreen as { controls: { token: number } }
    ).controls.token
    const again = run(first, { _tag: 'ShowControls' })
    const stale = run(again, { _tag: 'HideControls', token: firstToken })
    expect(shownOf(stale).fullscreen).toMatchObject({
      controls: { _tag: 'Shown' },
    })
    const lastToken = (
      shownOf(again).fullscreen as { controls: { token: number } }
    ).controls.token
    const hidden = run(again, { _tag: 'HideControls', token: lastToken })
    expect(shownOf(hidden).fullscreen).toMatchObject({
      controls: { _tag: 'Hidden' },
    })
  })
})

describe('Loads', () => {
  const texts = [
    item('t1', 'text/plain'),
    item('img'),
    item('t2', 'text/plain'),
  ]

  it('starts fetching the texts on screen', () => {
    const model = openOn(texts, texts[1])
    const shown = shownOf(model)
    expect(shown.entries.before[0].load).toEqual({ _tag: 'Loading' })
    expect(shown.entries.after[0].load).toEqual({ _tag: 'Loading' })
    expect(shown.entries.current.load).toEqual({ _tag: 'Idle' })
  })

  it('keeps a fetched text, or a failure', () => {
    const model = run(
      openOn(texts, texts[1]),
      {
        _tag: 'TextFetched',
        id: 't1',
        result: O.some({ text: 'hello', isPartial: true }),
      },
      { _tag: 'TextFetched', id: 't2', result: O.none },
    )
    const shown = shownOf(model)
    expect(shown.entries.before[0].load).toEqual({
      _tag: 'LoadedText',
      text: 'hello',
      isPartial: true,
    })
    expect(shown.entries.after[0].load).toEqual({ _tag: 'Failed' })
  })

  it('ignores a text that comes after its item stopped loading', () => {
    const fetched = run(openOn(texts, texts[1]), {
      _tag: 'TextFetched',
      id: 't1',
      result: O.none,
    })
    // A late answer for the same item changes nothing
    expect(
      run(fetched, {
        _tag: 'TextFetched',
        id: 't1',
        result: O.some({ text: 'late', isPartial: false }),
      }),
    ).toEqual(fetched)
    // Nor does one for an item that never loaded
    const idle = run(fetched, {
      _tag: 'TextFetched',
      id: 'img',
      result: O.some({ text: 'stray', isPartial: false }),
    })
    expect(shownOf(idle).entries.current.load).toEqual({ _tag: 'Idle' })
  })

  it('fetches nothing for an app renderer of texts, which reads its own', () => {
    const model = openOn(texts, texts[1], {
      ui: { renderers: { text: () => null } },
    })
    const shown = shownOf(model)
    expect(shown.entries.before[0].load).toEqual({ _tag: 'Idle' })
    expect(shown.entries.after[0].load).toEqual({ _tag: 'Idle' })
  })

  it('marks media loaded or failed by id', () => {
    const model = run(
      openOn(abc, item('a')),
      { _tag: 'MediaLoaded', id: 'a' },
      { _tag: 'MediaFailed', id: 'c' },
    )
    const shown = shownOf(model)
    expect(shown.entries.current.load).toEqual({ _tag: 'Loaded' })
    expect(shown.entries.after[1].load).toEqual({ _tag: 'Failed' })
  })
})

describe('Swipe down to dismiss', () => {
  const dismissing = run(openOn(abc, item('b')), { _tag: 'DismissStarted' })
  const release = (dy: number, velocity = 0): Gallery.Msg<never> => ({
    _tag: 'DismissReleased',
    dy,
    velocity,
    height: 800,
  })

  it('holds the item while the finger drags it', () => {
    expect(shownOf(dismissing).stage).toEqual({ _tag: 'Dismissing' })
  })

  it('closes past the share of the height', () => {
    expect(run(dismissing, release(121)).gallery._tag).toBe('Closed')
  })

  it('closes on a downward flick, however short', () => {
    expect(run(dismissing, release(30, 0.6)).gallery._tag).toBe('Closed')
  })

  it('springs back for a short slow drag, or an upward one', () => {
    for (const msg of [release(60), release(-200, -1)]) {
      const model = run(dismissing, msg)
      expect(shownOf(model).stage).toEqual({
        _tag: 'Resting',
        animate: true,
        tap: { _tag: 'None' },
      })
      expect(currentId(model)).toBe('b')
    }
  })

  it('leaves the fullscreen instead of closing, in fullscreen', () => {
    const model = run(
      openOn(abc, item('b')),
      { _tag: 'EnterFullscreen' },
      { _tag: 'DismissStarted' },
      release(300),
    )
    expect(model.gallery._tag).toBe('Open')
    expect(shownOf(model).fullscreen).toEqual({ _tag: 'Off' })
    expect(shownOf(model).stage).toEqual({
      _tag: 'Resting',
      animate: true,
      tap: { _tag: 'None' },
    })
  })

  it('springs back when the browser takes the gesture', () => {
    const model = run(dismissing, { _tag: 'SwipeCancelled' })
    expect(shownOf(model).stage).toEqual({
      _tag: 'Resting',
      animate: true,
      tap: { _tag: 'None' },
    })
  })

  it('does nothing when turned off', () => {
    const model = openOn(abc, item('b'), { swipeDownToDismiss: false })
    expect(
      run(model, { _tag: 'DismissStarted' }, release(400)).gallery._tag,
    ).toBe('Open')
  })

  it('ignores the buttons while a finger holds the item', () => {
    const model = run(
      dismissing,
      { _tag: 'Go', dir: 'Next' },
      { _tag: 'GoTo', id: 'c' },
    )
    expect(currentId(model)).toBe('b')
    expect(shownOf(model).stage).toEqual({ _tag: 'Dismissing' })
  })
})

describe('nativeFullscreen', () => {
  it('Never: the CSS fullscreen only, with no request to the browser', () => {
    const model = run(openOn(abc, item('a'), { nativeFullscreen: 'Never' }), {
      _tag: 'EnterFullscreen',
    })
    expect(shownOf(model).fullscreen).toMatchObject({
      _tag: 'On',
      native: false,
    })
    const [, cmd] = Gallery.update(
      { _tag: 'EnterFullscreen' },
      openOn(abc, item('a'), { nativeFullscreen: 'Never' }),
    )
    // No request to the browser
    expect(cmd).toEqual(Gallery.update({ _tag: 'NoOp' }, model)[1])
  })
})
