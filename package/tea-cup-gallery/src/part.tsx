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
import { cn } from '@rinn7e/tea-cup-prelude'
import * as A from 'fp-ts/Array'
import * as EqClass from 'fp-ts/Eq'
import * as O from 'fp-ts/Option'
import * as B from 'fp-ts/boolean'
import { pipe } from 'fp-ts/function'
import * as N from 'fp-ts/number'
import * as S from 'fp-ts/string'
import { type CSSProperties, type ReactElement, memo } from 'react'
import { type Dispatcher } from 'tea-cup-fp'

import {
  type Config,
  type Dir,
  DirEq,
  type Entry,
  type LinkCaption,
  LinkCaptionEq,
  type Msg,
  type Renderer,
  type Slot,
  type Zoom,
  ZoomEq,
  type ZoomLayerAttrs,
  getConfigEq,
  getEntryEq,
} from './type'
import { thumbnailDomId } from './util'
import {
  defaultActionsView,
  defaultBackdropView,
  defaultCarouselView,
  defaultCounterView,
  defaultFullscreenControlsView,
  defaultRenderers,
  defaultSlideButtonView,
  defaultThumbnailView,
  defaultTitleBarView,
  fileRenderer,
} from './view'

// Note [Memoized parts]
// ~~~~~~~~~~~~~~~~~~~~~
// The gallery is drawn from parts, each memoized with an `Eq` of its own
// props, so a change of the model renders only the parts it changes: a
// tap waiting for a second one renders none, showing the controls renders
// the controls, a picture that loaded renders its slot, a step renders the
// slots, the title, the counter and the two thumbnails that stop and start
// being current, never the N others.
//
// - Each part gets only its slice of the model (an item, its load, the
//   zoom of the current slot, an index), so its `Eq` is exact.
// - Items are compared with `config.itemEq`, the config by identity
//   (`getConfigEq`), and `dispatch` is never compared (`EqAlways`): the
//   gallery passes one that never changes and always reaches the owner's
//   latest (`GalleryComponent`).
// - A part makes its callbacks (a click) itself from `dispatch`, so no
//   new closure ever crosses a memo boundary.
// - The `ui` views are called inside the parts, so an app's own view is
//   rendered exactly as often as the default.

// The `Eq` of props that hold `config` (with the `Eq` of the items) and
// `dispatch`, from the `Eq`s of their other fields. `dispatch` is left out
// (`EqAlways`): it never changes (Note [Memoized parts]). The field `Eq`s
// are built once per `Eq` of the items, not on every comparison.
const propsEq = <Item, P extends { config: Config<Item> }>(
  fields: (itemEq: EqClass.Eq<Item>) => {
    [K in Exclude<keyof P, 'config' | 'dispatch'>]: EqClass.Eq<P[K]>
  },
): EqClass.Eq<P> => {
  const built = new WeakMap<EqClass.Eq<Item>, [string, EqClass.Eq<unknown>][]>()
  const eqsOf = (itemEq: EqClass.Eq<Item>) => {
    const known = built.get(itemEq)
    if (known === undefined) {
      const eqs = Object.entries(fields(itemEq)) as [
        string,
        EqClass.Eq<unknown>,
      ][]
      built.set(itemEq, eqs)
      return eqs
    } else {
      return known
    }
  }
  return {
    equals: (x, y) =>
      getConfigEq<Item>().equals(x.config, y.config) &&
      eqsOf(x.config.itemEq).every(([key, eq]) =>
        eq.equals(
          (x as Record<string, unknown>)[key],
          (y as Record<string, unknown>)[key],
        ),
      ),
  }
}

// `memo` keeps the props' type parameter
const memoParts = <P extends object>(
  component: (props: P) => ReactElement | null,
  eq: EqClass.Eq<P>,
) => memo(component, eq.equals) as unknown as (props: P) => ReactElement | null

type Base<Item> = {
  config: Config<Item>
  dispatch: Dispatcher<Msg<Item>>
}

// Backdrop
// ---------------------------------

export type BackdropProps<Item> = {
  isFullscreen: boolean
  config: Config<Item>
}

export const Backdrop = <Item,>({
  isFullscreen,
  config,
}: BackdropProps<Item>) =>
  (config.ui?.backdrop ?? defaultBackdropView)({ isFullscreen })

export const getBackdropPropsEq = <Item,>() =>
  propsEq<Item, BackdropProps<Item>>(() => ({ isFullscreen: B.Eq }))

export const BackdropMemo = memoParts(
  Backdrop,
  getBackdropPropsEq<unknown>(),
) as <Item>(props: BackdropProps<Item>) => ReactElement | null

// Title bar
// ---------------------------------

export type TitleBarProps<Item> = Base<Item> & {
  item: Item
  index: number
  count: number
}

export const TitleBar = <Item,>({
  item,
  index,
  count,
  config,
  dispatch,
}: TitleBarProps<Item>) =>
  (config.ui?.titleBar ?? defaultTitleBarView)({
    item,
    index,
    count,
    // The title bar shows outside the fullscreen only
    actions: (config.ui?.actions ?? defaultActionsView)({
      item,
      isFullscreen: false,
      config,
      dispatch,
    }),
    config,
    dispatch,
  })

export const getTitleBarPropsEq = <Item,>() =>
  propsEq<Item, TitleBarProps<Item>>((itemEq) => ({
    item: itemEq,
    index: N.Eq,
    count: N.Eq,
  }))

export const TitleBarMemo = memoParts(
  TitleBar,
  getTitleBarPropsEq<unknown>(),
) as <Item>(props: TitleBarProps<Item>) => ReactElement | null

// Renderer
// ---------------------------------

const zoomStyle = (zoom: Zoom): CSSProperties =>
  ({
    '--gallery-zoom-x': `${zoom.x}px`,
    '--gallery-zoom-y': `${zoom.y}px`,
    '--gallery-zoom-scale': `${zoom.scale}`,
  }) as CSSProperties

export const rendererOf = <Item,>(
  config: Config<Item>,
  kind: string,
): Renderer<Item> =>
  config.ui?.renderers?.[kind] ??
  (defaultRenderers as Record<string, Renderer<Item> | undefined>)[kind] ??
  config.ui?.fallbackRenderer ??
  fileRenderer

export type RendererProps<Item> = Base<Item> & {
  entry: Entry<Item>
  slot: Slot
  isFullscreen: boolean
  // The zoom of the current slot; the fitted item in the others
  zoom: Zoom
}

export const ItemRenderer = <Item,>({
  entry,
  slot,
  isFullscreen,
  zoom,
  config,
  dispatch,
}: RendererProps<Item>) => {
  const kind = config.kindOf(entry.item)
  const zoomLayer: ZoomLayerAttrs = {
    'data-gallery-zoom-layer': slot,
    style: zoomStyle(zoom),
  }
  return rendererOf(
    config,
    kind,
  )({
    item: entry.item,
    kind,
    load: entry.load,
    slot,
    isFullscreen,
    zoomLayer,
    config,
    dispatch,
  })
}

export const getRendererPropsEq = <Item,>() =>
  propsEq<Item, RendererProps<Item>>((itemEq) => ({
    entry: getEntryEq(itemEq),
    slot: S.Eq,
    isFullscreen: B.Eq,
    zoom: ZoomEq,
  }))

export const ItemRendererMemo = memoParts(
  ItemRenderer,
  getRendererPropsEq<unknown>(),
) as <Item>(props: RendererProps<Item>) => ReactElement | null

// Slot
// ---------------------------------

// One place of the strip: `Prev` and `Next` beside the current one. An
// empty neighbour (an end without wrap around) is a blank slot.
export type SlotProps<Item> = Base<Item> & {
  slot: Slot
  entry: O.Option<Entry<Item>>
  isFullscreen: boolean
  zoom: Zoom
}

export const StageSlot = <Item,>({
  slot,
  entry,
  isFullscreen,
  zoom,
  config,
  dispatch,
}: SlotProps<Item>) =>
  pipe(
    entry,
    O.fold(
      () => (
        <div
          data-gallery-slot={slot}
          className={cn(
            'absolute inset-0',
            slot === 'Prev' ? '-translate-x-full' : 'translate-x-full',
          )}
        />
      ),
      (present) => (
        <div
          data-gallery-slot={slot}
          data-gallery-kind={config.kindOf(present.item)}
          inert={slot !== 'Current'}
          aria-hidden={slot !== 'Current'}
          className={cn(
            'absolute inset-0 flex items-center justify-center overflow-hidden',
            slot === 'Prev' && '-translate-x-full',
            slot === 'Next' && 'translate-x-full',
          )}
        >
          <div
            data-gallery-dismiss-layer=''
            className='gallery-dismiss flex size-full items-center justify-center'
          >
            <ItemRendererMemo
              entry={present}
              slot={slot}
              isFullscreen={isFullscreen}
              zoom={zoom}
              config={config}
              dispatch={dispatch}
            />
          </div>
        </div>
      ),
    ),
  )

export const getSlotPropsEq = <Item,>() =>
  propsEq<Item, SlotProps<Item>>((itemEq) => ({
    slot: S.Eq,
    entry: O.getEq(getEntryEq(itemEq)),
    isFullscreen: B.Eq,
    zoom: ZoomEq,
  }))

export const StageSlotMemo = memoParts(
  StageSlot,
  getSlotPropsEq<unknown>(),
) as <Item>(props: SlotProps<Item>) => ReactElement | null

// Slide buttons
// ---------------------------------

export type SlideButtonProps<Item> = Base<Item> & {
  dir: Dir
  isEnabled: boolean
}

export const SlideButton = <Item,>({
  dir,
  isEnabled,
  config,
  dispatch,
}: SlideButtonProps<Item>) =>
  (config.ui?.slideButton ?? defaultSlideButtonView)({
    dir,
    isEnabled,
    onClick: (e) => {
      e.stopPropagation()
      dispatch({ _tag: 'Go', dir })
    },
  })

export const getSlideButtonPropsEq = <Item,>() =>
  propsEq<Item, SlideButtonProps<Item>>(() => ({
    dir: DirEq,
    isEnabled: B.Eq,
  }))

export const SlideButtonMemo = memoParts(
  SlideButton,
  getSlideButtonPropsEq<unknown>(),
) as <Item>(props: SlideButtonProps<Item>) => ReactElement | null

// Thumbnails
// ---------------------------------

export type ThumbnailProps<Item> = Base<Item> & {
  item: Item
  isCurrent: boolean
}

export const Thumbnail = <Item,>({
  item,
  isCurrent,
  config,
  dispatch,
}: ThumbnailProps<Item>) => {
  const id = config.item.id(item)
  return (config.ui?.thumbnail ?? defaultThumbnailView)({
    item,
    kind: config.kindOf(item),
    isCurrent,
    attrs: {
      id: thumbnailDomId(config.id, id),
      'data-gallery-thumbnail': id,
      'aria-current': isCurrent ? 'true' : undefined,
      onClick: (e) => {
        e.stopPropagation()
        dispatch({ _tag: 'GoTo', id })
      },
    },
    config,
  })
}

export const getThumbnailPropsEq = <Item,>() =>
  propsEq<Item, ThumbnailProps<Item>>((itemEq) => ({
    item: itemEq,
    isCurrent: B.Eq,
  }))

export const ThumbnailMemo = memoParts(
  Thumbnail,
  getThumbnailPropsEq<unknown>(),
) as <Item>(props: ThumbnailProps<Item>) => ReactElement | null

// The strip of thumbnails: it renders again when the current item changes,
// and then only the two thumbnails that stop and start being current do
export type CarouselProps<Item> = Base<Item> & {
  items: Item[]
  currentId: string
}

export const Carousel = <Item,>({
  items,
  currentId,
  config,
  dispatch,
}: CarouselProps<Item>) =>
  (config.ui?.carousel ?? defaultCarouselView)({
    thumbnails: items.map((item) => {
      const id = config.item.id(item)
      return (
        <ThumbnailMemo
          key={id}
          item={item}
          isCurrent={id === currentId}
          config={config}
          dispatch={dispatch}
        />
      )
    }),
    config,
  })

export const getCarouselPropsEq = <Item,>() =>
  propsEq<Item, CarouselProps<Item>>((itemEq) => ({
    items: A.getEq(itemEq),
    currentId: S.Eq,
  }))

export const CarouselMemo = memoParts(
  Carousel,
  getCarouselPropsEq<unknown>(),
) as <Item>(props: CarouselProps<Item>) => ReactElement | null

// Counter
// ---------------------------------

export type CounterProps<Item> = {
  index: number
  count: number
  config: Config<Item>
}

export const Counter = <Item,>({ index, count, config }: CounterProps<Item>) =>
  (config.ui?.counter ?? defaultCounterView)({ index, count })

export const getCounterPropsEq = <Item,>() =>
  propsEq<Item, CounterProps<Item>>(() => ({
    index: N.Eq,
    count: N.Eq,
  }))

export const CounterMemo = memoParts(Counter, getCounterPropsEq<unknown>()) as <
  Item,
>(
  props: CounterProps<Item>,
) => ReactElement | null

// Fullscreen controls
// ---------------------------------

export type FullscreenControlsProps<Item> = Base<Item> & {
  item: Item
  index: number
  count: number
  isShown: boolean
  link: O.Option<LinkCaption>
}

export const FullscreenControls = <Item,>({
  item,
  index,
  count,
  isShown,
  link,
  config,
  dispatch,
}: FullscreenControlsProps<Item>) =>
  (config.ui?.fullscreenControls ?? defaultFullscreenControlsView)({
    item,
    index,
    count,
    isShown,
    link,
    config,
    dispatch,
  })

export const getFullscreenControlsPropsEq = <Item,>() =>
  propsEq<Item, FullscreenControlsProps<Item>>((itemEq) => ({
    item: itemEq,
    index: N.Eq,
    count: N.Eq,
    isShown: B.Eq,
    link: O.getEq(LinkCaptionEq),
  }))

export const FullscreenControlsMemo = memoParts(
  FullscreenControls,
  getFullscreenControlsPropsEq<unknown>(),
) as <Item>(props: FullscreenControlsProps<Item>) => ReactElement | null
