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
import * as SUA from '@rinn7e/tea-cup-prelude/type/sorted-unique-array'
import * as ScrollContainer from '@rinn7e/tea-cup-scroll-container'
import * as S from 'fp-ts/string'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { LinkPaginationMemo } from '../src/component'
import { type Config, type Model, defaultMode, mkRefs } from '../src/type'

beforeAll(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
})

const mounted: (() => void)[] = []
afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount())
})

type Item = { id: string }

const eqWithKey = { equals: (a: Item, b: Item) => a.id === b.id }
const ord = {
  equals: eqWithKey.equals,
  compare: (a: Item, b: Item) => S.Ord.compare(a.id, b.id),
}

// The items `rowValues` got on each call, as their ids
const calls: string[] = []

// Each row's value: its id and its place in the items `rowValues` got
const rowValues = (items: Item[]): string[] => {
  calls.push(items.map((i) => i.id).join(''))
  return items.map((item, i) => `${item.id}${i}`)
}

const config = (isReversed: boolean) =>
  ({
    logic: {
      refs: mkRefs(),
      isReversed,
      ord,
      uniqueKeyField: (item: Item) => item.id,
      // Every row drawn: jsdom has no layout, so a virtualized list draws none
      scrollContainer: {
        ...ScrollContainer.chatConfig,
        virtualize: { _tag: 'Off' },
      },
    },
    ui: {
      rowValues,
      customItemUi: (row) => (
        <p data-item={row.rowValue}>{row.withPrevNextItem.item.id}</p>
      ),
      itemPrefixUi: (row) => <p data-prefix={row.rowValue} />,
      scrollbarClass: '',
      scrollToLatestCustomUi: null,
      loadingView: null,
    },
  }) as Config<Item, null, never, string>

const model: Model<Item> = {
  mode: {
    ...defaultMode<Item>(),
    dataSourceId: 'list',
    initial: { _tag: 'Loaded' },
    overallData: SUA.fromArray(
      eqWithKey,
      ord,
    )([{ id: 'a' }, { id: 'b' }, { id: 'c' }]),
    next: { _tag: 'Exhausted' },
  },
  flash: null,
  initialScroll: { _tag: 'Done' },
  scrollContainer: ScrollContainer.init({ _tag: 'AtEnd' }),
}

// Each drawn row, top to bottom, as `id rowValue` from its item view and
// from its prefix view
const drawn = (isReversed: boolean) => {
  calls.splice(0)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() =>
    root.render(
      <LinkPaginationMemo
        itemEq={eqWithKey}
        parentEq={{ equals: () => true }}
        config={config(isReversed)}
        parent={null}
        dispatchParent={() => {}}
        mkParentMsg={(msg) => msg}
        model={model}
      />,
    ),
  )
  mounted.push(() => {
    act(() => root.unmount())
    host.remove()
  })
  const of = (attr: string) =>
    Array.from(host.querySelectorAll(`[${attr}]`)).map(
      (el) => el.getAttribute(attr) ?? '',
    )
  const ids = Array.from(host.querySelectorAll('[data-item]')).map(
    (el) => el.textContent,
  )
  return {
    items: of('data-item').map((r, i) => `${ids[i]} ${r}`),
    prefixes: of('data-prefix').map((r, i) => `${ids[i]} ${r}`),
  }
}

describe('rowValues', () => {
  it.each([
    [false, 'abc', ['a a0', 'b b1', 'c c2']],
    [true, 'cba', ['c c0', 'b b1', 'a a2']],
  ])(
    'runs once per draw on the items as drawn, each row gets its own value (reversed %s)',
    (isReversed, items, expected) => {
      const rows = drawn(isReversed)
      expect(calls).toEqual([items])
      expect(rows.items).toEqual(expected)
      expect(rows.prefixes).toEqual(expected)
    },
  )
})
