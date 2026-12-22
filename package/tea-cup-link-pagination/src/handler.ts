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
import {
  cmdFromPromise,
  delayCmd,
  errorToString,
  updateAndCmd,
} from '@rinn7e/tea-cup-prelude'
import { type AppRouteUpdater } from '@rinn7e/tea-cup-prelude/type/app-route-updater'
import type * as CacheData from '@rinn7e/tea-cup-prelude/type/cache-data'
import {
  type HttpErrorString,
  mkHttpError,
} from '@rinn7e/tea-cup-prelude/type/http-error'
import * as SUA from '@rinn7e/tea-cup-prelude/type/sorted-unique-array'
import { type SortedUniqueArray } from '@rinn7e/tea-cup-prelude/type/sorted-unique-array'
import * as ScrollContainer from '@rinn7e/tea-cup-scroll-container'
import * as A from 'fp-ts/Array'
import * as E from 'fp-ts/Either'
import * as O from 'fp-ts/Option'
import type * as TE from 'fp-ts/TaskEither'
import { identity, pipe } from 'fp-ts/function'
import { Cmd } from 'tea-cup-fp'

import {
  type Edge,
  type EndpointHandler,
  type InitialEndpointResponse,
  type InitialScroll,
  type LogicConfig,
  type Model,
  type Msg,
  type ScrollToCurrentParam,
} from './type'
import {
  addOrUpdateData,
  keyEq,
  reopenEdge,
  reopenPrev,
  replaceFuncActionHandler,
  replaceFuncActionHandlerAsync,
} from './util'

/**
 * Loads the initial page of data for a freshly mounted list.
 *
 * Backs the `GetInitialData` message and is invoked internally by `init()`.
 * It always resets `initialScroll` to `Pending` and sets `initial` to
 * `Loading`, since a new mount has no committed scroll position and
 * nothing meaningful to show while the load is in flight.
 *
 * Do not dispatch `GetInitialData` for a list that is already mounted and
 * visible — that discards the currently displayed data and re-arms the
 * one-time initial scroll. To refresh an already-mounted list in place,
 * dispatch `RefreshInitialData` (handled by {@link refreshInitialDataHandler})
 * instead.
 */
export const getInitialDataHandler =
  (networkStatus: boolean) =>
  <Item, ItemMsg, Route>(
    model: Model<Item>,
  ): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
    const currentDataSourceId = model.mode.dataSourceId
    const newModel = {
      ...model,
      initialScroll: { _tag: 'Pending' },
      mode: {
        ...model.mode,
        initial: { _tag: 'Loading' },
      },
    } satisfies Model<Item>
    return [
      newModel,
      getInitialDataFromCacheCmd(networkStatus, currentDataSourceId, newModel),
    ]
  }

/**
 * Re-fetches the initial page of data for a list that is already mounted
 * and visible, without disturbing what the user is currently looking at.
 *
 * Backs the `RefreshInitialData` message. Use this to silently update an
 * open list — for example in response to a real-time push event — while the
 * user keeps looking at it:
 *
 * - If data is already loaded (`overallData` is non-empty), `initial`
 *   is left untouched so the list stays visible; only the underlying data
 *   is re-fetched in the background.
 * - If no data is loaded yet, `initial` is set to `Loading`, same as
 *   a fresh load.
 * - `initialScroll` is never modified. The one-time initial scroll for
 *   this mount was already resolved (or intentionally was not owed), and a
 *   background refresh must not re-trigger it.
 *
 * For the initial load of a newly mounted list, dispatch `GetInitialData`
 * (handled by {@link getInitialDataHandler}) instead.
 */
export const refreshInitialDataHandler =
  (networkStatus: boolean) =>
  <Item, ItemMsg, Route>(
    model: Model<Item>,
  ): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
    const currentDataSourceId = model.mode.dataSourceId
    const hasData = model.mode.overallData.value.length !== 0
    const newModel = {
      ...model,
      mode: {
        ...model.mode,
        initial: hasData ? model.mode.initial : { _tag: 'Loading' },
      },
    } satisfies Model<Item>
    return [
      newModel,
      getInitialDataFromCacheCmd(networkStatus, currentDataSourceId, newModel),
    ]
  }

/**
 * Both {@link getInitialDataHandler} and {@link refreshInitialDataHandler}
 * delegate to the same two-leg load sequence implemented by this function
 * and {@link getInitialDataFromApiResponseHandler}: a cache lookup, followed
 * by an API request. Both legs share the same invariants:
 *
 * - The list scrolls to its target at most once per mount, on whichever leg
 *   is first able to resolve the target with confidence.
 * - An already-loaded list is never reverted to a loading state by a
 *   subsequent refetch.
 *
 * The cache leg and the API leg resolve the same scroll target, but the API
 * response may reassign or clear `selectedKey`
 * (`InitialEndpointResponse.selectedKey`) — for example, when the previously
 * selected item is no longer available and the view falls back to the
 * newest unread item. So while a list opens at a target (`selectedKey`):
 *
 * - If the cached rows contain the target, the cache leg shows them and
 *   scrolls to it right away (`initialScroll` is `FromCache`). The API
 *   almost always confirms it; the API leg scrolls again only if it moved
 *   the target or the rows changed.
 * - The cache is read around the target (`InitialHandler`), so its rows
 *   always hold it, or there are none: then the loader stays until the API
 *   leg, which scrolls.
 *
 * Without a target (the newest page), the cache leg shows its rows and
 * scrolls, and the API leg doesn't scroll again.
 */
export const getInitialDataFromCacheResponseHandler = <
  Item,
  Parent,
  ItemMsg,
  Route,
>(
  networkStatus: boolean,
  config: LogicConfig<Item, Parent, ItemMsg>,
  dataSourceId: string,
  cache: RD.RemoteData<HttpErrorString, Item[]>,
  m: Model<Item>,
): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
  if (m.mode.dataSourceId === dataSourceId) {
    const cacheItems = cache._tag === 'RemoteSuccess' ? cache.value : []
    const selectedKey = m.mode.selectedKey
    const isOpening = m.initialScroll._tag === 'Pending'
    // An open at a target reads the cache around it (`InitialHandler`): its
    // rows hold the target, or there are none. So cached rows can always be
    // shown, and scrolled to.
    const showCache = cacheItems.length !== 0
    const newModel = showCache
      ? pipe({
          ...m,
          mode: {
            ...m.mode,
            // A list the API already answered stays `Loaded` through a
            // refresh: its ends load from rows the API gave, and keeping it
            // keeps the views at the ends (a trigger appearing and going
            // away above a reversed list moves the view in WebKit).
            initial:
              m.mode.initial._tag === 'Loaded'
                ? m.mode.initial
                : { _tag: 'Cached' },
            overallData: pipe(
              cacheItems,
              SUA.fromArray(keyEq(config), config.ord),
            ),
          },
        } satisfies Model<Item>)
      : m

    const shouldScroll = isOpening && showCache
    const initialScroll: InitialScroll = !shouldScroll
      ? newModel.initialScroll
      : selectedKey === null
        ? { _tag: 'Done' }
        : { _tag: 'FromCache', key: selectedKey }

    return pipe(
      [
        { ...newModel, initialScroll },
        getInitialDataFromApiCmd(
          networkStatus,
          newModel,
          showCache ? newModel.mode.overallData.value : cacheItems,
        ),
      ] satisfies [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>],
      shouldScroll
        ? updateAndCmd(scrollToCurrentHandler(config, { isGraceful: false }))
        : identity,
    )
  } else return [m, Cmd.none()]
}

// Whether two lists hold the same items, in the same order.
const sameKeys = <Item, Parent, ItemMsg>(
  config: LogicConfig<Item, Parent, ItemMsg>,
  a: Item[],
  b: Item[],
): boolean =>
  a.length === b.length &&
  a.every(
    (item, i) => config.uniqueKeyField(item) === config.uniqueKeyField(b[i]),
  )

// Handle api resposne
export const getInitialDataFromApiResponseHandler = <
  Item,
  Parent,
  ItemMsg,
  Route,
>(
  config: LogicConfig<Item, Parent, ItemMsg>,
  dataSourceId: string,
  result: E.Either<HttpErrorString, InitialEndpointResponse<Item>>,
  m: Model<Item>,
): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
  if (m.mode.dataSourceId === dataSourceId) {
    // Cache is saved to overallData, so we can just check that
    const cacheExist = m.mode.overallData.value.length > 0

    const newModel = (() => {
      if (result._tag === 'Left') {
        // With rows shown, they stay: the cached ones are what there is
        return cacheExist
          ? ({
              ...m,
              mode: { ...m.mode, initial: { _tag: 'Loaded' } },
            } satisfies Model<Item>)
          : ({
              ...m,
              mode: {
                ...m.mode,
                initial: { _tag: 'Failed', error: result.left },
              },
            } satisfies Model<Item>)
      }
      if (result._tag === 'Right') {
        // We pass current overall data to ensure that, transformation func
        // in the config has access to latest overall data (which is populated
        // by cache initiall)
        const newOverallData = result.right.dataF(m.mode.overallData.value)
        return pipe({
          ...m,
          mode: {
            ...m.mode,
            initial: { _tag: 'Loaded' },
            // A load in flight or a failure of the newer end is kept: this
            // response only says whether there is anything newer
            next: result.right.nextIsMax
              ? { _tag: 'Exhausted' }
              : reopenEdge(m.mode.next),
            selectedKey:
              result.right.selectedKey === undefined
                ? m.mode.selectedKey
                : result.right.selectedKey,
            overallData: pipe(
              newOverallData,
              SUA.fromArray(keyEq(config), config.ord),
            ),
          },
        } satisfies Model<Item>)
      } else return m
    })()

    // Scroll here unless the cache leg already did. This is the leg that
    // resolves the final target, since the API response may have reassigned
    // or cleared `selectedKey` after the cache leg ran — so it is the last
    // opportunity to scroll for this mount. After a scroll to the cached
    // rows, scroll again (hidden while it runs) only if the API moved the
    // target; if it only changed the rows, scroll without hiding, which moves
    // the view only if the target left it. Once `initialScroll` is `Done`, it
    // is also what prevents a later refresh (via `refreshInitialDataHandler`)
    // from moving the view again.
    // A first load that failed with nothing to show hasn't opened the list:
    // the open (and its scroll) is still owed to the load that brings rows.
    const openFailed = newModel.mode.initial._tag === 'Failed'

    const scroll = ((): ScrollToCurrentParam | null => {
      if (openFailed) return null
      switch (m.initialScroll._tag) {
        case 'Pending':
          return { isGraceful: false }
        case 'FromCache':
          if (newModel.mode.selectedKey !== m.initialScroll.key) {
            return { isGraceful: false }
          } else if (
            !sameKeys(
              config,
              newModel.mode.overallData.value,
              m.mode.overallData.value,
            )
          ) {
            return { isGraceful: true }
          } else {
            return null
          }
        case 'Done':
          return null
      }
    })()

    return pipe(
      {
        ...newModel,
        initialScroll: openFailed ? m.initialScroll : { _tag: 'Done' },
      } satisfies Model<Item>,
      scroll ? scrollToCurrentHandler(config, scroll) : (m) => [m, Cmd.none()],
    )
  } else return [m, Cmd.none()]
}

export const setNewSelectedKeyHandler = <Item, Parent, ItemMsg, Route>(
  networkStatus: boolean,
  config: LogicConfig<Item, Parent, ItemMsg>,
  model: Model<Item>,
  msg: {
    dataSourceId: string
    selectedKey: string | null
    triggerScrollToCurrent?: ScrollToCurrentParam
    shouldReload?: true
  },
): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
  if (msg.dataSourceId === model.mode.dataSourceId) {
    const newModel = {
      ...model,
      mode: {
        ...model.mode,
        selectedKey: msg.selectedKey,
      },
    } satisfies Model<Item>

    return pipe(
      newModel,
      // `shouldReload` here means the mounted list's TARGET is changing (a
      // new `selectedKey`), which is a genuine re-resolution — closer to
      // `init()` than to a same-target refresh — so this intentionally calls
      // `getInitialDataHandler`, not `refreshInitialDataHandler`, even though
      // no live call site sets `shouldReload` today.
      msg.shouldReload
        ? getInitialDataHandler(networkStatus)
        : (m) =>
            [m, Cmd.none()] satisfies [
              Model<Item>,
              Cmd<Msg<Item, ItemMsg, Route>>,
            ],
      msg.triggerScrollToCurrent
        ? updateAndCmd(
            scrollToCurrentHandler(config, msg.triggerScrollToCurrent),
          )
        : identity<[Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>]>,
    )
  } else return [model, Cmd.none()]
}

// Scroll to the newest item: the end of a reversed list, the start of
// another. The container holds it there until it settles.
export const scrollToNewestHandler = <Item, Parent, ItemMsg, Route>(
  config: LogicConfig<Item, Parent, ItemMsg>,
  model: Model<Item>,
  behavior: ScrollContainer.Behavior = 'smooth',
): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => [
  {
    ...model,
    scrollContainer: ScrollContainer.scrollToHandler(
      config.isReversed ? { _tag: 'End' } : { _tag: 'Start' },
      behavior,
      Date.now(),
    )(model.scrollContainer),
  },
  Cmd.none(),
]

// The scroll container's own message
export const scrollContainerMsgHandler =
  <Item, Parent, ItemMsg, Route>(
    config: LogicConfig<Item, Parent, ItemMsg>,
    subMsg: ScrollContainer.Msg,
  ) =>
  (model: Model<Item>): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
    const [scrollContainer, cmd] = ScrollContainer.update(
      config.scrollContainer,
    )(subMsg, model.scrollContainer)
    return [
      { ...model, scrollContainer },
      cmd.map(
        (m): Msg<Item, ItemMsg, Route> => ({
          _tag: 'ScrollContainerMsg',
          subMsg: m,
        }),
      ),
    ]
  }

// The reader took over (the scroll container's `ReaderScrolled`) from the
// open's scroll to the cached target: the API's answer must not pull them
// back to it
export const endOpenOnReaderHandler =
  <Item, ItemMsg, Route>(subMsg: ScrollContainer.Msg) =>
  (model: Model<Item>): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => [
    subMsg._tag === 'ReaderScrolled' && model.initialScroll._tag === 'FromCache'
      ? { ...model, initialScroll: { _tag: 'Done' } }
      : model,
    Cmd.none(),
  ]

// The scroll container's header or footer came into view (`EdgeShown`):
// load the end there, the older one at the start of a reversed list (the
// newer one at the start of another), while it is idle. A failed end loads
// again only by its Retry: offline, it would fail again at once.
export const loadAtEdgeHandler =
  <Item, Parent, ItemMsg, Route>(
    networkStatus: boolean,
    config: LogicConfig<Item, Parent, ItemMsg>,
    subMsg: ScrollContainer.Msg,
  ) =>
  (model: Model<Item>): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
    if (subMsg._tag === 'EdgeShown') {
      const isPrev = (subMsg.edge === 'Start') === config.isReversed
      const edge = isPrev ? model.mode.prev : model.mode.next
      if (edge._tag !== 'Idle') {
        return [model, Cmd.none()]
      } else if (isPrev) {
        return getMorePrevDataHandler<Item, ItemMsg, Route>(
          networkStatus,
          model,
        )
      } else {
        return getMoreNextDataHandler<Item, ItemMsg, Route>(
          networkStatus,
          model,
        )
      }
    } else {
      return [model, Cmd.none()]
    }
  }

// How long a search result's row is highlighted: as long as its fade
// (`bg-fade-out` in `assets/style.css`, 2000 ms after a delay of 100 ms)
export const FLASH_MS = 2100

// Jump to the item `itemKey` (a search result): the container lands its row
// under `scrollToKeyOffset` and holds it there while the rows around it grow,
// until the reader scrolls. The row is highlighted (`flash`) for `FLASH_MS`:
// a timer then clears it (`FlashDone` with its `seq`), whether or not the row
// was drawn meanwhile.
export const scrollToKeyHandler = <Item, ItemMsg, Route>(
  model: Model<Item>,
  itemKey: string,
): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
  const seq = (model.flash?.seq ?? 0) + 1
  return [
    {
      ...model,
      scrollContainer: ScrollContainer.scrollToHandler(
        { _tag: 'Key', key: itemKey, offset: 0, onlyIfHidden: false },
        'smooth',
        Date.now(),
      )(model.scrollContainer),
      flash: { key: itemKey, seq },
    },
    delayCmd(FLASH_MS, { _tag: 'FlashDone', seq }),
  ]
}

// Run `msg.func` against all the items; it may also change the route. The
// list's `config` fixes the type of the items `msg.func` is given.
export const replaceFuncHandler = <Item, Parent, ItemMsg, Route>(
  _config: LogicConfig<Item, Parent, ItemMsg>,
  model: Model<Item>,
  msg: {
    func: (
      items: SortedUniqueArray<Item>,
    ) => [SortedUniqueArray<Item>, AppRouteUpdater<Route>]
  },
): [Model<Item>, AppRouteUpdater<Route>] =>
  replaceFuncActionHandler(model, msg.func)

// `replaceFuncHandler` for a change of each item, which doesn't change the
// route.
export const mapFuncHandler = <Item, Parent, ItemMsg>(
  config: LogicConfig<Item, Parent, ItemMsg>,
  model: Model<Item>,
  msg: {
    func: (item: Item) => Item
  },
): Model<Item> => {
  const [newModel] = replaceFuncHandler(config, model, {
    func: (as) => [SUA.map(keyEq(config), config.ord)(msg.func)(as), null],
  })
  return newModel
}

export const addOrUpdateDataHandler = <Item, Parent, ItemMsg>(
  config: LogicConfig<Item, Parent, ItemMsg>,
  model: Model<Item>,
  msg: {
    dataSourceId: string
    value: { data: Item; previousId: string | null }[]
    compareId: (item: Item, id: string) => boolean
  },
): Model<Item> => {
  if (msg.dataSourceId === model.mode.dataSourceId) {
    // console.log(
    //   '[MSG_STATE][reducer] AddOrUpdateData msg received:',
    //   msg.value,
    // )

    const resultState = pipe(
      msg.value,
      A.reduce(model, (currentState, el) =>
        addOrUpdateData(
          config,
          el.data,
          el.previousId,
          msg.compareId,
        )(currentState),
      ),
    )

    return reopenPrev(resultState)
  } else return model
}

// -------------------------------------------------------------
// Cmd
// -------------------------------------------------------------

export const getInitialDataFromCacheCmd = <Item, ItemMsg, Route>(
  networkStatus: boolean,
  dataSourceId: string,
  model: Model<Item>,
): Cmd<Msg<Item, ItemMsg, Route>> => {
  return cmdFromPromise(
    async () => {
      const { cache } = model.mode.initialHandler()

      const cacheResult = (await cache(networkStatus)).data
      return pipe(cacheResult, RD.mapLeft(mkHttpError))
    },
    (r) => {
      if (r.tag === 'Ok')
        return {
          _tag: 'GetInitialDataFromCacheResponse',
          dataSourceId,
          cache: r.value,
        } satisfies Msg<Item, ItemMsg, Route>
      else {
        // A cache that can't be read is no cache: the API request still runs.
        console.warn(
          'Error from func: getInitialDataFromCacheCmd: ' +
            errorToString(r.err),
        )
        return {
          _tag: 'GetInitialDataFromCacheResponse',
          dataSourceId,
          cache: RD.failure(mkHttpError(errorToString(r.err))),
        } satisfies Msg<Item, ItemMsg, Route>
      }
    },
  )
}

// Run an endpoint and send its result. A `Left` is the endpoint's own error and
// is passed on as it is. An endpoint that throws instead (e.g. while saving its
// response) is reported as a failed response too, so the list doesn't stay
// loading.
const runEndpoint = <Result, M>(
  name: string,
  endpoint: TE.TaskEither<HttpErrorString, Result>,
  toMsg: (result: E.Either<HttpErrorString, Result>) => M,
): Cmd<M> =>
  cmdFromPromise(endpoint, (r) => {
    if (r.tag === 'Ok') {
      return toMsg(r.value)
    } else {
      console.warn(`Error from func: ${name}: ` + errorToString(r.err))
      return toMsg(E.left(mkHttpError(errorToString(r.err))))
    }
  })

export const getInitialDataFromApiCmd = <Item, ItemMsg, Route>(
  networkStatus: boolean,
  model: Model<Item>,
  // The cached rows, shown or not, so the endpoint can drop stale ones.
  cacheData: Item[],
): Cmd<Msg<Item, ItemMsg, Route>> => {
  const { endpoint } = model.mode.initialHandler()

  return runEndpoint(
    'getInitialDataFromApiCmd',
    endpoint(networkStatus, cacheData),
    (result) =>
      ({
        _tag: 'GetInitialDataFromApiResponse',
        dataSourceId: model.mode.dataSourceId,
        result,
      }) satisfies Msg<Item, ItemMsg, Route>,
  )
}

// Broken (`SetState` replaces the model with one built from `model`, as it
// was when `ReplaceFuncAsync` arrived), see `ReplaceFuncAsync` in `type.ts`
export const replaceFuncAsyncCmd = <Item, ItemMsg, Route>(
  model: Model<Item>,
  msg: {
    func: (
      items: SortedUniqueArray<Item>,
    ) => Promise<[SortedUniqueArray<Item>, AppRouteUpdater<Route>]>
  },
): Cmd<Msg<Item, ItemMsg, Route>> => {
  return cmdFromPromise(
    async () => {
      const newState = await replaceFuncActionHandlerAsync(model, msg.func)
      return newState
    },
    (r) => {
      if (r.tag === 'Ok')
        return {
          _tag: 'SetState',
          value: r.value[0],
          routeUpdater: r.value[1],
        }
      else {
        console.warn(
          'Error from func: replaceFuncAsyncCmd: ' + errorToString(r.err),
        )
        return { _tag: 'NoOp' }
      }
    },
  )
}

// The open's scroll: to the target row (`selectedKey`), or to the newest
// item without one, instantly. The row's top lands at the offset of
// `selectedAnchor` when that is its anchor (a stored reading position, the
// pixel a restore lands it at), at the top of the view otherwise. The scroll
// container hides the list until it is there unless `isGraceful` (the API
// changed the rows around a target already shown), and stores where it
// landed (`onAnchor`). The container
// holds the row while the rows around it still grow (late bodies, images
// above it), so there is nothing to wait for. A row already in view stays
// where it is.
export const scrollToCurrentHandler =
  <Item, Parent, ItemMsg, Route>(
    logicConfig: LogicConfig<Item, Parent, ItemMsg>,
    param: ScrollToCurrentParam,
  ) =>
  (model: Model<Item>): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
    const key = model.mode.selectedKey
    const anchor = model.mode.selectedAnchor
    const target: ScrollContainer.Target =
      key === null
        ? logicConfig.isReversed
          ? { _tag: 'End' }
          : { _tag: 'Start' }
        : {
            _tag: 'Key',
            key,
            offset: anchor !== null && anchor.key === key ? anchor.offset : 0,
            onlyIfHidden: true,
          }
    return [
      {
        ...model,
        scrollContainer: ScrollContainer.scrollToHandler(
          target,
          'instant',
          Date.now(),
          !param.isGraceful,
        )(model.scrollContainer),
      },
      Cmd.none(),
    ]
  }

export const addToPrevOverallDataHandler = <Item, Parent, ItemMsg>(
  config: LogicConfig<Item, Parent, ItemMsg>,
  model: Model<Item>,
  value: Item[],
): Model<Item> => {
  const overallData = pipe(
    model.mode.overallData,
    SUA.concat(keyEq(config), config.ord)(value),
  )

  return {
    ...model,
    mode: {
      ...model.mode,
      overallData,
    },
  }
}

export const addToNextOverallDataHandler = <Item, Parent, ItemMsg>(
  config: LogicConfig<Item, Parent, ItemMsg>,
  model: Model<Item>,
  value: Item[],
): Model<Item> => {
  const overallData = pipe(
    model.mode.overallData,
    SUA.concat(keyEq(config), config.ord)(value),
  )

  return {
    ...model,
    mode: {
      ...model.mode,
      overallData,
    },
  }
}

// The rows the cache leg of a page added that its API answer doesn't hold
// leave the list: the device caches a scattered subset of the list, so its
// page reaches further than the server's. Kept, the oldest of them was the
// next page's cursor, and the rows between it and the API's last row were
// never asked for. Rows on screen before the cache leg stay,
// and so does a row a live update moved meanwhile (its place in the order
// changed) to this side of the page's far end: the page could not hold it,
// and it is no cursor past the page. A row changed in place (an unseen
// count, a body loading) or moved past the far end leaves like the others.
const dropUnconfirmedCacheRows = <Item, Parent, ItemMsg>(
  config: LogicConfig<Item, Parent, ItemMsg>,
  end: 'prev' | 'next',
  model: Model<Item>,
  overallDataBeforeCache: Item[],
  cacheRows: Item[],
  incomingData: Item[],
): Model<Item> => {
  const isIn = (items: Item[]) => (item: Item) =>
    pipe(items, A.elem(keyEq(config))(item))
  const unconfirmed = pipe(
    cacheRows,
    A.filter(
      (row) => !isIn(overallDataBeforeCache)(row) && !isIn(incomingData)(row),
    ),
  )
  if (unconfirmed.length === 0) return model
  // The row of the page furthest along its end: the API's, or, with an empty
  // answer, the cursor row
  const sorted = pipe(
    incomingData.length === 0 ? overallDataBeforeCache : incomingData,
    A.sort(config.ord),
  )
  const farEnd = end === 'prev' ? A.last(sorted) : A.head(sorted)
  const isNearSide = (item: Item): boolean =>
    farEnd._tag === 'Some' &&
    (end === 'prev'
      ? config.ord.compare(item, farEnd.value) < 0
      : config.ord.compare(item, farEnd.value) > 0)
  const leaves = (item: Item): boolean =>
    pipe(
      unconfirmed,
      A.findFirst((row) => keyEq(config).equals(row, item)),
      O.match(
        () => false,
        (row) => config.ord.compare(item, row) === 0 || !isNearSide(item),
      ),
    )
  return {
    ...model,
    mode: {
      ...model.mode,
      overallData: pipe(
        model.mode.overallData,
        SUA.filter((item: Item) => !leaves(item)),
      ),
    },
  }
}

// Whether a load of the end can start.
const canLoad = (edge: Edge): boolean =>
  edge._tag === 'Idle' || edge._tag === 'Failed'

export const getMorePrevDataHandler = <Item, ItemMsg, Route>(
  networkStatus: boolean,
  model: Model<Item>,
): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
  // An end that failed loads again: a retry
  if (
    canLoad(model.mode.prev) &&
    model.mode.initial._tag === 'Loaded' &&
    model.mode.overallData.value.length !== 0
  ) {
    const newModel = {
      ...model,
      mode: {
        ...model.mode,
        prev: { _tag: 'Loading' },
      },
    } satisfies Model<Item>
    const { cache, endpoint } = model.mode.prevHandler(
      model.mode.overallData.value,
    )(model.mode.prevSize)
    return [
      newModel,
      getMorePrevDataFromCacheCmd<Item, ItemMsg, Route>(
        networkStatus,
        model.mode.dataSourceId,
        cache,
        endpoint,
        newModel,
      ),
    ]
  } else {
    return [model, Cmd.none()]
  }
}

export const getMorePrevDataFromCacheResponseHandler = <
  Item,
  Parent,
  ItemMsg,
  Route,
>(
  networkStatus: boolean,
  config: LogicConfig<Item, Parent, ItemMsg>,
  dataSourceId: string,
  endpoint: EndpointHandler<Item>,
  cache: RD.RemoteData<HttpErrorString, Item[]>,
  m: Model<Item>,
): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
  if (m.mode.dataSourceId === dataSourceId) {
    const newModel =
      cache._tag === 'RemoteSuccess' && cache.value.length !== 0
        ? addToPrevOverallDataHandler<Item, Parent, ItemMsg>(
            config,
            m,
            cache.value,
          )
        : m
    return [
      newModel,
      getMorePrevDataFromApiCmd<Item, ItemMsg, Route>(
        networkStatus,
        dataSourceId,
        endpoint,
        cache,
        m.mode.overallData.value,
        newModel,
      ),
    ]
  } else return [m, Cmd.none()]
}

export const getMorePrevDataFromApiResponseHandler = <
  Item,
  Parent,
  ItemMsg,
  Route,
>(
  config: LogicConfig<Item, Parent, ItemMsg>,
  dataSourceId: string,
  overallDataBeforeCache: Item[],
  result: E.Either<HttpErrorString, Item[]>,
  m: Model<Item>,
  // The rows this page's cache leg added
  cacheRows: Item[],
): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
  if (m.mode.dataSourceId === dataSourceId) {
    if (result._tag === 'Left') {
      return [
        {
          ...m,
          mode: {
            ...m.mode,
            // An end found exhausted meanwhile stays so
            prev:
              m.mode.prev._tag === 'Exhausted'
                ? m.mode.prev
                : { _tag: 'Failed', error: result.left },
          },
        },
        Cmd.none(),
      ]
    } else {
      const incomingData = result.right
      const newModel = addToPrevOverallDataHandler<Item, Parent, ItemMsg>(
        config,
        dropUnconfirmedCacheRows(
          config,
          'prev',
          m,
          overallDataBeforeCache,
          cacheRows,
          incomingData,
        ),
        incomingData,
      )

      const uniqueIncomingData = pipe(
        incomingData,
        A.filter(
          (el) => !pipe(overallDataBeforeCache, A.elem(keyEq(config))(el)),
        ),
      )

      const isMax = uniqueIncomingData.length === 0

      return [
        {
          ...newModel,
          mode: {
            ...newModel.mode,
            // An end found exhausted meanwhile (the first page's API
            // answer) stays so
            prev:
              isMax || m.mode.prev._tag === 'Exhausted'
                ? { _tag: 'Exhausted' }
                : { _tag: 'Idle' },
          },
        },
        Cmd.none(),
      ]
    }
  } else return [m, Cmd.none()]
}

export const getMoreNextDataHandler = <Item, ItemMsg, Route>(
  networkStatus: boolean,
  model: Model<Item>,
): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
  // An end that failed loads again: a retry
  if (
    canLoad(model.mode.next) &&
    model.mode.initial._tag === 'Loaded' &&
    model.mode.overallData.value.length !== 0
  ) {
    const newModel = {
      ...model,
      mode: {
        ...model.mode,
        next: { _tag: 'Loading' },
      },
    } satisfies Model<Item>
    const { cache, endpoint } = model.mode.nextHandler(
      model.mode.overallData.value,
    )(model.mode.nextSize)
    return [
      newModel,
      getMoreNextDataFromCacheCmd<Item, ItemMsg, Route>(
        networkStatus,
        model.mode.dataSourceId,
        cache,
        endpoint,
        newModel,
      ),
    ]
  } else {
    return [model, Cmd.none()]
  }
}

export const getMoreNextDataFromCacheResponseHandler = <
  Item,
  Parent,
  ItemMsg,
  Route,
>(
  networkStatus: boolean,
  config: LogicConfig<Item, Parent, ItemMsg>,
  dataSourceId: string,
  endpoint: EndpointHandler<Item>,
  cache: RD.RemoteData<HttpErrorString, Item[]>,
  m: Model<Item>,
): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
  if (m.mode.dataSourceId === dataSourceId) {
    const newModel =
      cache._tag === 'RemoteSuccess' && cache.value.length !== 0
        ? addToNextOverallDataHandler<Item, Parent, ItemMsg>(
            config,
            m,
            cache.value,
          )
        : m
    return [
      newModel,
      getMoreNextDataFromApiCmd<Item, ItemMsg, Route>(
        networkStatus,
        dataSourceId,
        endpoint,
        cache,
        m.mode.overallData.value,
        newModel,
      ),
    ]
  } else return [m, Cmd.none()]
}

export const getMoreNextDataFromApiResponseHandler = <
  Item,
  Parent,
  ItemMsg,
  Route,
>(
  config: LogicConfig<Item, Parent, ItemMsg>,
  dataSourceId: string,
  overallDataBeforeCache: Item[],
  result: E.Either<HttpErrorString, Item[]>,
  m: Model<Item>,
  // The rows this page's cache leg added
  cacheRows: Item[],
): [Model<Item>, Cmd<Msg<Item, ItemMsg, Route>>] => {
  if (m.mode.dataSourceId === dataSourceId) {
    if (result._tag === 'Left') {
      return [
        {
          ...m,
          mode: {
            ...m.mode,
            // An end found exhausted meanwhile stays so
            next:
              m.mode.next._tag === 'Exhausted'
                ? m.mode.next
                : { _tag: 'Failed', error: result.left },
          },
        },
        Cmd.none(),
      ]
    } else {
      const incomingData = result.right
      const newModel = addToNextOverallDataHandler<Item, Parent, ItemMsg>(
        config,
        dropUnconfirmedCacheRows(
          config,
          'next',
          m,
          overallDataBeforeCache,
          cacheRows,
          incomingData,
        ),
        incomingData,
      )

      const currentSelectedKey = m.mode.selectedKey

      const incomingNext = pipe(
        incomingData,
        A.filter((el) => config.uniqueKeyField(el) !== currentSelectedKey),
      )

      const uniqueIncomingData = pipe(
        incomingNext,
        A.filter(
          (el) => !pipe(overallDataBeforeCache, A.elem(keyEq(config))(el)),
        ),
      )

      const isMax = uniqueIncomingData.length === 0

      return [
        {
          ...newModel,
          mode: {
            ...newModel.mode,
            // An end found exhausted meanwhile (the first page's API
            // answer) stays so
            next:
              isMax || m.mode.next._tag === 'Exhausted'
                ? { _tag: 'Exhausted' }
                : { _tag: 'Idle' },
          },
        },
        Cmd.none(),
      ]
    }
  } else return [m, Cmd.none()]
}

export const getMorePrevDataFromCacheCmd = <Item, ItemMsg, Route>(
  _networkStatus: boolean,
  dataSourceId: string,
  cache: () => Promise<CacheData.Type<Item[]>>,
  endpoint: EndpointHandler<Item>,
  _model: Model<Item>,
): Cmd<Msg<Item, ItemMsg, Route>> => {
  return cmdFromPromise(
    async () => {
      const cacheResult = (await cache()).data
      return pipe(cacheResult, RD.mapLeft(mkHttpError))
    },
    (r) => {
      if (r.tag === 'Ok')
        return {
          _tag: 'GetMorePrevDataFromCacheResponse',
          dataSourceId,
          endpoint,
          cache: r.value,
        } satisfies Msg<Item, ItemMsg, Route>
      // A cache that can't be read is no cache: the API request still runs.
      else
        return {
          _tag: 'GetMorePrevDataFromCacheResponse',
          dataSourceId,
          endpoint,
          cache: RD.failure(mkHttpError(errorToString(r.err))),
        } satisfies Msg<Item, ItemMsg, Route>
    },
  )
}

export const getMorePrevDataFromApiCmd = <Item, ItemMsg, Route>(
  networkStatus: boolean,
  dataSourceId: string,
  endpoint: EndpointHandler<Item>,
  cacheRD: RD.RemoteData<HttpErrorString, Item[]>,
  overallDataBeforeCache: Item[],
  _model: Model<Item>,
): Cmd<Msg<Item, ItemMsg, Route>> => {
  const cacheData = cacheRD._tag === 'RemoteSuccess' ? cacheRD.value : []

  return runEndpoint(
    'getMorePrevDataFromApiCmd',
    endpoint(networkStatus, cacheData),
    (result) =>
      ({
        _tag: 'GetMorePrevDataFromApiResponse',
        dataSourceId,
        overallDataBeforeCache,
        cacheRows: cacheData,
        result,
      }) satisfies Msg<Item, ItemMsg, Route>,
  )
}

export const getMoreNextDataFromCacheCmd = <Item, ItemMsg, Route>(
  _networkStatus: boolean,
  dataSourceId: string,
  cache: () => Promise<CacheData.Type<Item[]>>,
  endpoint: EndpointHandler<Item>,
  _model: Model<Item>,
): Cmd<Msg<Item, ItemMsg, Route>> => {
  return cmdFromPromise(
    async () => {
      const cacheResult = (await cache()).data
      return pipe(cacheResult, RD.mapLeft(mkHttpError))
    },
    (r) => {
      if (r.tag === 'Ok')
        return {
          _tag: 'GetMoreNextDataFromCacheResponse',
          dataSourceId,
          endpoint,
          cache: r.value,
        } satisfies Msg<Item, ItemMsg, Route>
      // A cache that can't be read is no cache: the API request still runs.
      else
        return {
          _tag: 'GetMoreNextDataFromCacheResponse',
          dataSourceId,
          endpoint,
          cache: RD.failure(mkHttpError(errorToString(r.err))),
        } satisfies Msg<Item, ItemMsg, Route>
    },
  )
}

export const getMoreNextDataFromApiCmd = <Item, ItemMsg, Route>(
  networkStatus: boolean,
  dataSourceId: string,
  endpoint: EndpointHandler<Item>,
  cacheRD: RD.RemoteData<HttpErrorString, Item[]>,
  overallDataBeforeCache: Item[],
  _model: Model<Item>,
): Cmd<Msg<Item, ItemMsg, Route>> => {
  const cacheData = cacheRD._tag === 'RemoteSuccess' ? cacheRD.value : []

  return runEndpoint(
    'getMoreNextDataFromApiCmd',
    endpoint(networkStatus, cacheData),
    (result) =>
      ({
        _tag: 'GetMoreNextDataFromApiResponse',
        dataSourceId,
        overallDataBeforeCache,
        cacheRows: cacheData,
        result,
      }) satisfies Msg<Item, ItemMsg, Route>,
  )
}
