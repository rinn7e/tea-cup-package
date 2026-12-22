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
import * as RD from '@devexperts/remote-data-ts'
import { NullableEq } from '@rinn7e/tea-cup-prelude'
import { type AppRouteUpdater } from '@rinn7e/tea-cup-prelude/type/app-route-updater'
import * as CacheData from '@rinn7e/tea-cup-prelude/type/cache-data'
import {
  type HttpErrorString,
  HttpErrorStringEq,
} from '@rinn7e/tea-cup-prelude/type/http-error'
import {
  type Size,
  SizeEq,
  defaultPageSize,
  size,
} from '@rinn7e/tea-cup-prelude/type/size'
import * as SUA from '@rinn7e/tea-cup-prelude/type/sorted-unique-array'
import { type SortedUniqueArray } from '@rinn7e/tea-cup-prelude/type/sorted-unique-array'
import * as ScrollContainer from '@rinn7e/tea-cup-scroll-container'
import type * as E from 'fp-ts/Either'
import * as EqClass from 'fp-ts/Eq'
import { type IO } from 'fp-ts/IO'
import { type Option } from 'fp-ts/Option'
import type * as OrdClass from 'fp-ts/Ord'
import * as TE from 'fp-ts/TaskEither'
import * as B from 'fp-ts/boolean'
import * as N from 'fp-ts/number'
import * as S from 'fp-ts/string'
import { type JSX } from 'react'
import { type Cmd, type Sub } from 'tea-cup-fp'

// Type
// ----------------------------------------------

// Mutable variables
export type Refs = {
  // container ref
  containerRef: { current: HTMLDivElement | null }
}

export const mkRefs = (): Refs => ({
  containerRef: { current: null },
})

export type CacheHandler<Item> = (
  networkStatus: boolean,
) => Promise<CacheData.Type<Item[]>>

// Endpoint type for next or prev handler
// - cacheData is needed to delete stale cache
export type EndpointHandler<Item> = (
  networkStatus: boolean,
  cacheData: Item[],
) => TE.TaskEither<HttpErrorString, Item[]>

export type InitialEndpointResponse<Item> = {
  dataF: (currentOverall: Item[]) => Item[]
  nextIsMax: boolean
  selectedKey?: string | null
}

// Endpoint type for initial handler
// - cacheData is needed to delete stale cache
// - calculate `nextIsMax` by:
//   - if no `selectedData` then, we know `nextIsMax === true`
//   - if the next data is less than the `pageSize`, then we know there is no more next data
export type InitialEndpointHandler<Item> = (
  networkStatus: boolean,
  cacheData: Item[],
) => TE.TaskEither<HttpErrorString, InitialEndpointResponse<Item>>

// How to load the first page. When the list opens at a target
// (`Mode.selectedKey`), `cache` must return the cached page around the target
// (it and the items before and after it), or nothing when the target isn't
// cached, like `endpoint` does: the cache step shows the cached rows and
// scrolls to the target in them.
export type InitialHandler<Item> = () => {
  cache: CacheHandler<Item>
  endpoint: InitialEndpointHandler<Item>
}

// The loading state of the first page. Its items are in `overallData`.
export type Initial =
  // Not asked for yet (a model made before `init`)
  | { _tag: 'NotStarted' }
  | { _tag: 'Loading' }
  // The cached rows are shown, and the API is still deciding: its answer
  // replaces them. The ends don't load yet, from rows about to be replaced.
  | { _tag: 'Cached' }
  | { _tag: 'Failed'; error: HttpErrorString }
  // The API answered (or failed with the cached rows shown)
  | { _tag: 'Loaded' }

export const InitialEq: EqClass.Eq<Initial> = {
  equals: (a, b) => {
    if (a._tag === 'Failed' && b._tag === 'Failed') {
      return HttpErrorStringEq.equals(a.error, b.error)
    } else {
      return a._tag === b._tag
    }
  },
}

// The loading state of one end of the list (older or newer items).
export type Edge =
  // Can load more
  | { _tag: 'Idle' }
  | { _tag: 'Loading' }
  // The last load failed; a load can retry it
  | { _tag: 'Failed'; error: HttpErrorString }
  // Nothing more on this end
  | { _tag: 'Exhausted' }

export const EdgeEq: EqClass.Eq<Edge> = {
  equals: (a, b) => {
    if (a._tag === 'Failed' && b._tag === 'Failed') {
      return HttpErrorStringEq.equals(a.error, b.error)
    } else {
      return a._tag === b._tag
    }
  },
}

export type Mode<Item> = {
  // A unique key used to identify the data source of the component.
  // Mainly used as debugging at the moment.
  dataSourceId: string

  prevHandler: (overallData: Item[]) => (size: Size) => {
    cache: () => Promise<CacheData.Type<Item[]>>
    endpoint: EndpointHandler<Item>
  }
  overallData: SortedUniqueArray<Item>
  prev: Edge
  prevSize: Size

  initialHandler: InitialHandler<Item>
  initial: Initial

  // Identify current selected item using uniqueKeyField
  // Scroll to this value on initial load
  selectedKey: string | null
  // Where the open lands the selected item: its row's top this far from the
  // view's top edge (a stored reading position, the pixel a restore lands it
  // at), while `key` is still `selectedKey`. null, or another key (the API
  // moved the target): at the top of the view
  selectedAnchor: ScrollContainer.Anchor | null

  nextHandler: (overallData: Item[]) => (size: Size) => {
    cache: () => Promise<CacheData.Type<Item[]>>
    endpoint: EndpointHandler<Item>
  }
  next: Edge
  nextSize: Size
}

export function mkModeEq<Item>(itemEq: EqClass.Eq<Item>) {
  return EqClass.struct<Mode<Item>>({
    dataSourceId: S.Eq,
    prevHandler: { equals: () => true },
    overallData: SUA.getEq(itemEq),
    prev: EdgeEq,
    prevSize: SizeEq,
    initialHandler: { equals: () => true },
    initial: InitialEq,
    selectedKey: NullableEq(S.Eq),
    selectedAnchor: NullableEq(ScrollContainer.AnchorEq),
    nextHandler: { equals: () => true },
    next: EdgeEq,
    nextSize: SizeEq,
  })
}

export function defaultMode<Item>(): Mode<Item> {
  return {
    dataSourceId: '',
    prevHandler: () => () => {
      return {
        cache: async () => CacheData.fromRD(RD.initial),
        endpoint: () => TE.right([]),
      }
    },
    overallData: SUA.empty(),
    prev: { _tag: 'Idle' },
    prevSize: size(defaultPageSize),
    // isScrollToCurrentDone: false,

    initialHandler: () => ({
      cache: async () => CacheData.fromRD(RD.initial),
      endpoint: () => TE.right({ dataF: () => [], nextIsMax: true }),
    }),
    initial: { _tag: 'NotStarted' },
    selectedKey: null,
    selectedAnchor: null,

    nextHandler: () => () => {
      return {
        cache: async () => CacheData.fromRD(RD.initial),
        endpoint: () => TE.right([]),
      }
    },
    next: { _tag: 'Idle' },
    nextSize: size(defaultPageSize),
  }
}

// A row of the list: its item with its neighbours, and its own value from
// `UiConfig.rowValues`
export type RowParam<Item, RowValue = undefined> = {
  withPrevNextItem: WithPrevAndNext<Item>
  rowValue: RowValue
}

export type CustomUiParam<Item, Parent, RowValue = undefined> = RowParam<
  Item,
  RowValue
> & {
  parent: Parent
  selectedItem: Option<Item>
  dataSourceId: string
}

export type LogicConfig<Item, Parent, ItemMsg> = {
  refs: Refs

  isReversed: boolean
  ord: OrdClass.Ord<Item>
  // The item's identity. Items with the same key are the same item
  // (`keyEq` in `util.ts`).
  uniqueKeyField: (item: Item) => string

  update: (parent: Parent, msg: ItemMsg, model: Item) => [Item, Cmd<ItemMsg>]
  // The item's own subscriptions (e.g. its drawer). Their messages reach the
  // item through `ChildMsg`, like the ones `update` handles.
  subscriptions: (model: Item) => Sub<ItemMsg>
  // How far below the container's top a `ScrollToKey` target lands, e.g.
  // under a search bar floating over the list. 0 when not given.
  scrollToKeyOffset?: (container: HTMLElement) => number
  // How the scroll container (`tea-cup-scroll-container`, the one writer of
  // the scroll position) keeps it: `chatConfig` for a reversed list,
  // `feedConfig` for one with its newest items on top
  scrollContainer: ScrollContainer.Config
}

export type WithPrevAndNext<Item> = {
  nextItem: Item | null
  item: Item
  prevItem: Item | null
}

export type UiConfig<Item, Parent, RowValue = undefined> = {
  // A function on how to render an item
  customItemUi: (param: CustomUiParam<Item, Parent, RowValue>) => JSX.Element
  // A value per row that depends on the rows around it, run once per draw
  // on the items top to bottom; it returns one value per item, in order.
  // Each row gets its own as `rowValue`. Without it, `rowValue` is undefined.
  rowValues?: (items: Item[]) => RowValue[]
  scrollbarClass: string

  scrollToLatestCustomUi:
    | ((props: {
        parent: Parent
        onClick: () => void
        isVisible: boolean
      }) => JSX.Element)
    | null
  loadingView: (() => JSX.Element) | null
  prevLoadingIndicatorView?: () => JSX.Element | null
  nextLoadingIndicatorView?: () => JSX.Element | null
  prevIsMaxCustomView?: (parent: Parent) => JSX.Element | null
  nextIsMaxCustomView?: (parent: Parent) => JSX.Element | null
  // Shown when loading an end failed; `retry` loads it again
  prevFailedCustomView?: (parent: Parent, retry: () => void) => JSX.Element
  nextFailedCustomView?: (parent: Parent, retry: () => void) => JSX.Element
  // Each item is a row of the scroll container, with no groups around rows
  // (an anchor is a row, and a row growing inside a group would not count
  // as a resize above the view): a view drawn above an item inside its row
  // (e.g. the date of the first message of a day), and a view over the list
  // given the item at its top and whether the reader scrolls (e.g. that
  // date, floating)
  itemPrefixUi?: (row: RowParam<Item, RowValue>) => JSX.Element | null
  topItemOverlayUi?: (
    item: Item | null,
    isScrolling: boolean,
  ) => JSX.Element | null
}

export type Config<Item, Parent, ItemMsg, RowValue = undefined> = {
  logic: LogicConfig<Item, Parent, ItemMsg>
  ui: UiConfig<Item, Parent, RowValue>
}

export function mkLogicConfigEq<Item, Parent, ItemMsg>(
  _itemEq: EqClass.Eq<Item>,
) {
  return EqClass.struct<LogicConfig<Item, Parent, ItemMsg>>({
    refs: { equals: () => true },
    isReversed: B.Eq,
    ord: { equals: () => true },
    uniqueKeyField: { equals: () => true },

    update: { equals: () => true },
    subscriptions: { equals: () => true },
    scrollToKeyOffset: { equals: () => true },
    scrollContainer: ScrollContainer.ConfigEq,
  })
}

export function mkUiConfigEq<Item, Parent, RowValue = undefined>(
  _eqA: EqClass.Eq<Item>,
) {
  return EqClass.struct<UiConfig<Item, Parent, RowValue>>({
    customItemUi: { equals: () => true },
    rowValues: { equals: () => true },
    scrollbarClass: S.Eq,
    scrollToLatestCustomUi: NullableEq({ equals: () => true }),
    loadingView: NullableEq({ equals: () => true }),
    prevLoadingIndicatorView: { equals: () => true },
    nextLoadingIndicatorView: { equals: () => true },
    prevIsMaxCustomView: { equals: () => true },
    nextIsMaxCustomView: { equals: () => true },
    prevFailedCustomView: { equals: () => true },
    nextFailedCustomView: { equals: () => true },
    itemPrefixUi: { equals: () => true },
    topItemOverlayUi: { equals: () => true },
  })
}

export function mkConfigEq<Item, Parent, ItemMsg, RowValue = undefined>(
  itemEq: EqClass.Eq<Item>,
) {
  return EqClass.struct<Config<Item, Parent, ItemMsg, RowValue>>({
    logic: mkLogicConfigEq(itemEq),
    ui: mkUiConfigEq(itemEq),
  })
}

// The highlight of a search result's row (`ScrollToKey`): the row of `key`
// fades from the highlight color while it is set, from the start of the fade
// when it is drawn. A timer as long as the fade clears it (`FlashDone`, by
// `seq`), so a row drawn later doesn't fade. `seq` counts the highlights: the
// timer of an older one leaves a newer one, and the row's React key has it,
// so a second highlight of the same row starts the fade again.
export type Flash = { key: string; seq: number }

export const FlashEq: EqClass.Eq<Flash> = EqClass.struct({
  key: S.Eq,
  seq: N.Eq,
})

export type Model<Item> = {
  mode: Mode<Item>

  // Keeps the reading position: called with the row at the top of the view
  // the scroll container reports (`onAnchor`), on every scroll of the list
  // shown and once a scroll of ours put it in place
  onAnchor?: (dataSourceId: string, anchor: ScrollContainer.Anchor) => IO<void>

  /**
   * Tracks the one-time initial scroll for the current mount.
   *
   * Reset to `Pending` only when a list is (re-)mounted, via `GetInitialData`
   * / `init()`. It is left untouched by `RefreshInitialData` so that an
   * in-place refresh of an already-mounted list never re-triggers a scroll.
   */
  initialScroll: InitialScroll
  // The scroll container's state: who holds the position, the last decision
  // for the view to apply, and whether the list is hidden while it is placed
  scrollContainer: ScrollContainer.Model
  // The search result's row highlighted last
  flash: Flash | null
  // Whether the reader moves the list now: from their scroll input
  // (`ReaderScrolled`) until the list comes to rest (`ScrollSettled`)
  readerScrolling?: boolean
  // The older and newer pages that arrived while the reader moved the list,
  // in order. They go in once it comes to rest: rows added above a list the
  // reader moves need the position moved by their height, which iOS doesn't
  // allow while a finger or a fling moves it, so the rows would wait out of
  // reach above the old first row, and the reader would bounce at it with
  // blank space above. Held, the end shows its loader until then.
  heldPages?: HeldPage<Item>[]
}

// A page of older or newer items as it arrives (`Model.heldPages`)
export type HeldPage<Item> = Extract<
  Msg<Item, never, never>,
  {
    _tag:
      | 'GetMorePrevDataFromCacheResponse'
      | 'GetMorePrevDataFromApiResponse'
      | 'GetMoreNextDataFromCacheResponse'
      | 'GetMoreNextDataFromApiResponse'
  }
>

export type InitialScroll =
  // Not scrolled yet: the next load that resolves the target scrolls.
  | { _tag: 'Pending' }
  // Scrolled to the target `key` among the cached rows. The API load may
  // still move the target or change the rows around it.
  | { _tag: 'FromCache'; key: string }
  // Scrolled for good.
  | { _tag: 'Done' }

export const InitialScrollEq: EqClass.Eq<InitialScroll> = {
  equals: (a, b) =>
    a._tag === 'FromCache' && b._tag === 'FromCache'
      ? a.key === b.key
      : a._tag === b._tag,
}

export function ModelEq<Item>(itemEq: EqClass.Eq<Item>) {
  return EqClass.struct<Model<Item>>({
    mode: mkModeEq(itemEq),
    onAnchor: { equals: () => true },

    initialScroll: InitialScrollEq,
    scrollContainer: ScrollContainer.ModelEq,
    flash: NullableEq(FlashEq),
    readerScrolling: { equals: (a, b) => a === b },
    heldPages: { equals: (a, b) => a === b },
  })
}

export type ScrollToCurrentParam = {
  isGraceful: boolean
  // ^ whether or not 'ScrollToCurrent' is trigger by initial api load
  // or graceful switch (no api load)
}

// -------------------------------------------
// Prop
// -------------------------------------------

export type Props<
  Item,
  Parent,
  ParentMsg,
  ItemMsg,
  Route,
  RowValue = undefined,
> = {
  itemEq: EqClass.Eq<Item>
  parentEq: EqClass.Eq<Parent>
  config: Config<Item, Parent, ItemMsg, RowValue>
  parent: Parent // props from parent to be passed into customUI

  dispatchParent: (p: ParentMsg) => void
  mkParentMsg: (msg: Msg<Item, ItemMsg, Route>) => ParentMsg
  model: Model<Item>
}

export function PropsEq<
  Item,
  Parent,
  ParentMsg,
  ItemMsg,
  Route,
  RowValue = undefined,
>(itemEq: EqClass.Eq<Item>, parentEq: EqClass.Eq<Parent>) {
  return EqClass.struct<
    Props<Item, Parent, ParentMsg, ItemMsg, Route, RowValue>
  >({
    itemEq: { equals: () => true },
    parentEq: { equals: () => true },
    config: mkConfigEq(itemEq),
    parent: parentEq,

    dispatchParent: { equals: () => true },
    mkParentMsg: { equals: () => true },
    model: ModelEq(itemEq),
  })
}

// -------------------------------------------
// Msg
// -------------------------------------------

export type Msg<Item, ItemMsg, Route> =
  // --------------------------------------------
  // General
  | { _tag: 'NoOp' }
  | {
      _tag: 'SetState'
      value: Model<Item>
      routeUpdater?: AppRouteUpdater<Route>
    }
  | {
      // Given a function, map it to each data (depends on mode)
      _tag: 'MapFunc'
      func: (item: Item) => Item
    }
  | {
      // Given a function, run it against all the data
      _tag: 'ReplaceFunc'
      func: (
        items: SortedUniqueArray<Item>,
      ) => [SortedUniqueArray<Item>, AppRouteUpdater<Route>]
    }
  | {
      _tag: 'ScrollToNewest'
      // Smooth when not given
      behavior?: ScrollContainer.Behavior
    }
  | {
      _tag: 'ScrollToKey'
      key: string
    }
  // The highlight number `seq` (`flash`) is over: its timer, as long as the
  // row's fade (`FLASH_MS`), ran out
  | { _tag: 'FlashDone'; seq: number }
  // Broken, and nothing sends it: it overwrites the changes made while its
  // promise runs. Do the async work in the owner's Cmd and send `ReplaceFunc`
  // with the result instead. See
  // https://github.com/rinn7e/tea-cup-package/issues/3
  | {
      _tag: 'ReplaceFuncAsync'
      func: (
        items: SortedUniqueArray<Item>,
      ) => Promise<[SortedUniqueArray<Item>, AppRouteUpdater<Route>]>
    }
  // Sent when the scroll container's header or footer comes into view
  // (`EdgeShown`, see `loadAtEdgeHandler`), or by a Retry
  | { _tag: 'GetMorePrevData' }
  | {
      _tag: 'GetMorePrevDataFromCacheResponse'
      dataSourceId: string
      endpoint: EndpointHandler<Item>
      cache: RD.RemoteData<HttpErrorString, Item[]>
    }
  | {
      _tag: 'GetMorePrevDataFromApiResponse'
      dataSourceId: string
      overallDataBeforeCache: Item[]
      // The rows the cache leg of this page added. Those the API answer
      // doesn't confirm leave the list with it
      cacheRows: Item[]
      result: E.Either<HttpErrorString, Item[]>
    }
  | { _tag: 'GetMoreNextData' }
  | {
      _tag: 'GetMoreNextDataFromCacheResponse'
      dataSourceId: string
      endpoint: EndpointHandler<Item>
      cache: RD.RemoteData<HttpErrorString, Item[]>
    }
  | {
      _tag: 'GetMoreNextDataFromApiResponse'
      dataSourceId: string
      overallDataBeforeCache: Item[]
      // The rows the cache leg of this page added. Those the API answer
      // doesn't confirm leave the list with it
      cacheRows: Item[]
      result: E.Either<HttpErrorString, Item[]>
    }
  // --------------------------------------------
  // Datasource specific
  | {
      // Find and update existing data. If it does not exist, add the data.
      _tag: 'AddOrUpdateData'
      dataSourceId: string
      value: { data: Item; previousId: string | null }[]
      compareId: (item: Item, id: string) => boolean
    }
  | {
      _tag: 'AddToPrevOverallData'
      dataSourceId: string
      value: Item[]
    }
  | {
      _tag: 'AddToNextOverallData'
      dataSourceId: string
      value: Item[]
    }
  | {
      _tag: 'SetNewSelectedKey'
      dataSourceId: string
      selectedKey: string | null
      triggerScrollToCurrent?: ScrollToCurrentParam
      shouldReload?: true
    }
  | {
      /**
       * Loads the initial page of data for a newly mounted list. Dispatched
       * internally by `init()`. Resets the one-time scroll obligation and
       * shows a loading state until the data arrives.
       *
       * Do not dispatch this for a list that is already mounted and visible
       * — use `RefreshInitialData` instead.
       */
      _tag: 'GetInitialData'
    }
  | {
      /**
       * Re-fetches the initial page of data for a list that is already
       * mounted and visible, without disturbing what is currently
       * displayed or re-triggering the one-time initial scroll. Intended
       * for silently refreshing an open list, e.g. in response to a
       * real-time update.
       */
      _tag: 'RefreshInitialData'
    }
  | {
      _tag: 'GetInitialDataFromCacheResponse'
      dataSourceId: string
      cache: RD.RemoteData<HttpErrorString, Item[]>
    }
  | {
      _tag: 'GetInitialDataFromApiResponse'
      dataSourceId: string
      result: E.Either<HttpErrorString, InitialEndpointResponse<Item>>
    }
  | {
      _tag: 'ChildMsg'
      childId: string
      subMsg: ItemMsg
    }
  // The scroll container's own messages
  | { _tag: 'ScrollContainerMsg'; subMsg: ScrollContainer.Msg }
