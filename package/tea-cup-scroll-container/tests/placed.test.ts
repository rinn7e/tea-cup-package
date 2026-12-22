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
// The list hidden while a scroll of ours puts it in place (`placing`), and
// shown again by that scroll's `Placed`.
import { describe, expect, it } from 'vitest'

import * as SC from '../src'
import { chat, free, now, send } from './helper'

const hiddenTo = (target: SC.Target): SC.Msg => ({
  _tag: 'ScrollTo',
  target,
  behavior: 'instant',
  now,
  hide: true,
})

describe('a scroll of ours that hides the list', () => {
  it('records the decision that hid it', () => {
    const after = send(chat, hiddenTo({ _tag: 'End' }), free)
    expect(after.placing?.seq).toBe(after.pendingAdjust?.seq)
    expect(SC.isPlacing(after)).toBe(true)
  })

  it('does not hide the list when not asked to', () => {
    const after = send(
      chat,
      {
        _tag: 'ScrollTo',
        target: { _tag: 'End' },
        behavior: 'smooth',
        now,
        hide: false,
      },
      free,
    )
    expect(after.placing).toBeNull()
  })

  it('hides it for a restore too', () => {
    const after = send(
      chat,
      { _tag: 'Restore', anchor: { key: 'm3', offset: -40 }, hide: true },
      free,
    )
    expect(after.placing?.seq).toBe(after.pendingAdjust?.seq)
  })

  it('keeps it hidden through a newer decision that does not hide', () => {
    const hidden = send(chat, hiddenTo({ _tag: 'End' }), free)
    const after = send(
      chat,
      { _tag: 'ViewportResized', prev: 800, next: 500 },
      { ...hidden, follow: { _tag: 'AtEnd' } },
    )
    expect(after.pendingAdjust?.seq).toBe(2)
    expect(after.placing?.seq).toBe(1)
  })
})

describe('Placed', () => {
  it('shows the list again for its own decision', () => {
    const hidden = send(chat, hiddenTo({ _tag: 'End' }), free)
    const seq = hidden.placing!.seq
    const after = send(chat, { _tag: 'Placed', seq }, hidden)
    expect(after.placing).toBeNull()
    expect(SC.isPlacing(after)).toBe(false)
  })

  it('leaves the list hidden by a newer hiding decision', () => {
    const first = send(chat, hiddenTo({ _tag: 'End' }), free)
    const second = send(
      chat,
      hiddenTo({ _tag: 'Key', key: 'm3', offset: 0, onlyIfHidden: true }),
      first,
    )
    expect(second.placing?.seq).toBe(2)
    // The first scroll's frame comes: the second still puts the list in place
    const early = send(chat, { _tag: 'Placed', seq: 1 }, second)
    expect(early).toBe(second)
    const done = send(chat, { _tag: 'Placed', seq: 2 }, early)
    expect(done.placing).toBeNull()
  })

  it('changes nothing for a list not hidden', () => {
    expect(send(chat, { _tag: 'Placed', seq: 1 }, free)).toBe(free)
  })
})

describe('EdgeShown', () => {
  it("is the owner's: the container's model stays as it is", () => {
    expect(send(chat, { _tag: 'EdgeShown', edge: 'Start' }, free)).toBe(free)
  })
})

describe('PlacedLate', () => {
  const late = (
    model: SC.Model,
    seq = model.placing?.seq ?? 0,
    aimedKey: string | null = 'm3',
  ) => send(chat, { _tag: 'PlacedLate', seq, now: now + 6000, aimedKey }, model)
  const toKey: SC.Target = {
    _tag: 'Key',
    key: 'm3',
    offset: -150,
    onlyIfHidden: true,
  }
  // The same scroll, wherever its row is now
  const wherever = (command: SC.Command | undefined) =>
    command?._tag === 'ScrollToKey'
      ? { ...command, onlyIfHidden: false }
      : command
  const restore: SC.Msg = {
    _tag: 'Restore',
    anchor: { key: 'm3', offset: -40 },
    hide: true,
  }

  it.each([
    { name: 'a scroll to a row', msg: hiddenTo(toKey) },
    { name: 'a scroll to the end', msg: hiddenTo({ _tag: 'End' }) },
    { name: 'a scroll to the start', msg: hiddenTo({ _tag: 'Start' }) },
    { name: 'a restore', msg: restore },
  ])('decides $name once more, still hidden', ({ msg }) => {
    const hidden = send(chat, msg, free)
    const again = late(hidden)
    expect(again.pendingAdjust?.command).toEqual(
      wherever(hidden.pendingAdjust?.command),
    )
    expect(again.pendingAdjust?.seq).toBe(2)
    expect(again.follow._tag).toBe(hidden.follow._tag)
    expect(again.placing).toEqual({ seq: 2, scroll: null })
  })

  it('shows the list at once when its row was in view and left there', () => {
    const hidden = send(chat, hiddenTo(toKey), free)
    const shown = late(hidden, hidden.placing?.seq, null)
    expect(shown.placing).toBeNull()
    expect(shown.pendingAdjust).toBe(hidden.pendingAdjust)
  })

  it('holds the row for its whole time again', () => {
    const again = late(send(chat, hiddenTo(toKey), free))
    expect(again.follow).toMatchObject({
      _tag: 'Navigating',
      until: now + 6000 + SC.MAX_NAVIGATE_MS,
    })
  })

  it('shows the list the second time', () => {
    const again = late(send(chat, hiddenTo(toKey), free))
    const shown = late(again)
    expect(shown.placing).toBeNull()
    expect(shown.pendingAdjust).toBe(again.pendingAdjust)
  })

  it('decides a list loaded again under the same number once more too', () => {
    const second = () => send(chat, hiddenTo(toKey), send(chat, restore, free))
    late(second())
    expect(late(second()).pendingAdjust?.seq).toBe(3)
  })

  it('leaves the list to a newer hiding decision', () => {
    const newer = send(chat, restore, send(chat, hiddenTo(toKey), free))
    expect(late(newer, 1)).toBe(newer)
  })

  // Where the list settled before the late frame: the end or the row
  const settled = (msg: SC.Msg, atEnd: boolean) =>
    send(
      chat,
      {
        _tag: 'ScrollSettled',
        geometry: { scrollTop: 400, scrollHeight: 1000, clientHeight: 600 },
        anchor: { key: 'm3', offset: 0 },
        atEnd,
        now,
      },
      send(chat, msg, free),
    )

  it.each([
    { name: 'under way', model: send(chat, hiddenTo(toKey), free) },
    { name: 'settled at a row', model: settled(restore, false) },
    {
      name: 'settled at the end',
      model: settled(hiddenTo({ _tag: 'End' }), true),
    },
  ])(
    'shows the list where the reader took it, the scroll $name',
    ({ model }) => {
      const reader = send(
        chat,
        { _tag: 'ReaderScrolled', input: 'wheel' },
        model,
      )
      const shown = late(reader)
      expect(shown.placing).toBeNull()
      expect(shown.pendingAdjust).toBe(reader.pendingAdjust)
    },
  )

  it('leaves a list settled at its end at its row when a row was added since', () => {
    const added = send(
      chat,
      {
        _tag: 'ItemsChanged',
        prepended: 0,
        appended: 1,
        removed: 0,
        anchor: { key: 'm3', offset: 0 },
      },
      settled(hiddenTo({ _tag: 'End' }), true),
    )
    const shown = late(added)
    expect(shown.placing).toBeNull()
    expect(shown.follow._tag).toBe('Free')
    expect(shown.pendingAdjust).toBe(added.pendingAdjust)
  })

  it('decides the newest scroll of ours, though that one did not hide it', () => {
    // An open from cached rows, then the API's answer around the same row
    const newer = send(
      chat,
      {
        _tag: 'ScrollTo',
        target: { ...toKey, offset: -40 },
        behavior: 'smooth',
        now,
        hide: false,
      },
      send(chat, hiddenTo(toKey), free),
    )
    const again = late(newer)
    expect(again.pendingAdjust?.command).toEqual(
      wherever(newer.pendingAdjust?.command),
    )
    expect(again.placing).toEqual({ seq: 3, scroll: null })
  })

  it('decides no scroll again that came after the reader took over', () => {
    const reader = send(
      chat,
      { _tag: 'ReaderScrolled', input: 'wheel' },
      send(chat, hiddenTo(toKey), free),
    )
    const newer = SC.scrollToHandler(toKey, 'smooth', now)(reader)
    expect(late(newer).pendingAdjust).toBe(newer.pendingAdjust)
  })

  it('still decides the scroll after a resize moved the settled list', () => {
    const resized = send(
      chat,
      { _tag: 'ViewportResized', prev: 600, next: 400 },
      settled(restore, false),
    )
    expect(resized.pendingAdjust?.command._tag).toBe('ScrollBy')
    expect(late(resized).pendingAdjust?.command).toMatchObject({
      _tag: 'ScrollToKey',
      key: 'm3',
    })
  })
})

describe('ModelEq', () => {
  it.each([
    hiddenTo({ _tag: 'End' }),
    hiddenTo({ _tag: 'Start' }),
    { _tag: 'Restore', anchor: { key: 'm3', offset: 0 }, hide: true },
    { _tag: 'Restore', anchor: { key: 'm3', offset: 1 }, hide: true },
  ] satisfies SC.Msg[])('tells a placement by its scroll', (msg) => {
    const { placing } = send(chat, msg, free)
    const others = [
      hiddenTo({ _tag: 'Key', key: 'm3', offset: 0, onlyIfHidden: true }),
      {
        _tag: 'Restore',
        anchor: { key: 'm4', offset: 0 },
        hide: true,
      } satisfies SC.Msg,
    ].map((other) => send(chat, other, free).placing)
    const isSame = (other: SC.Model['placing']) =>
      SC.ModelEq.equals({ ...free, placing }, { ...free, placing: other })
    expect(isSame(send(chat, msg, free).placing)).toBe(true)
    expect([null, ...others].filter(isSame)).toEqual([])
  })
})
