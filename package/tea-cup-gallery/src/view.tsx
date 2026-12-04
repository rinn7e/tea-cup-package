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
import * as EqClass from 'fp-ts/Eq'
import * as O from 'fp-ts/Option'
import { pipe } from 'fp-ts/function'
import { type JSX, type ReactNode, memo } from 'react'

import {
  type ActionsArg,
  type BackdropArg,
  type BuiltinKind,
  type CarouselArg,
  type CounterArg,
  type FullscreenControlsArg,
  type LinkCaption,
  LinkCaptionEq,
  type Renderer,
  type RendererArg,
  type SlideButtonArg,
  type ThumbnailArg,
  type TitleBarArg,
} from './type'
import { formatBytes } from './util'

// Icons
// ---------------------------------

const icon = (path: ReactNode, className?: string): JSX.Element => (
  <svg
    viewBox='0 0 24 24'
    fill='none'
    stroke='currentColor'
    strokeWidth={2}
    strokeLinecap='round'
    strokeLinejoin='round'
    aria-hidden='true'
    className={cn('size-6 shrink-0', className)}
  >
    {path}
  </svg>
)

export const closeIcon = (className?: string) =>
  icon(<path d='M6 6l12 12M18 6L6 18' />, className)

export const chevronIcon = (dir: 'Prev' | 'Next', className?: string) =>
  icon(
    <path d={dir === 'Prev' ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />,
    className,
  )

export const downloadIcon = (className?: string) =>
  icon(<path d='M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19h14' />, className)

export const enterFullscreenIcon = (className?: string) =>
  icon(<path d='M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5' />, className)

export const exitFullscreenIcon = (className?: string) =>
  icon(<path d='M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' />, className)

export const fileIcon = (className?: string) =>
  icon(
    <>
      <path d='M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' />
      <path d='M14 3v5h5' />
    </>,
    className,
  )

// A round icon button on the dark background
export const iconButtonClass =
  'inline-flex size-10 items-center justify-center rounded-full text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-30'

// Chrome
// ---------------------------------

export const defaultBackdropView = ({ isFullscreen }: BackdropArg) => (
  <div
    data-gallery-backdrop=''
    className={cn(
      'absolute inset-0',
      isFullscreen ? 'bg-black' : 'bg-neutral-950',
    )}
  />
)

export const defaultActionsView = <Item,>({
  item,
  isFullscreen,
  config,
  dispatch,
}: ActionsArg<Item>) => (
  <div className='flex shrink-0 items-center gap-1'>
    {pipe(
      config.item.download(item),
      O.fold(
        () => null,
        (download) => (
          <a
            href={download.url}
            download={download.fileName}
            aria-label='Download'
            title='Download'
            className={iconButtonClass}
          >
            {downloadIcon()}
          </a>
        ),
      ),
    )}
    <button
      type='button'
      aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
      title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
      data-gallery-fullscreen-toggle=''
      className={iconButtonClass}
      onClick={() => dispatch({ _tag: 'ToggleFullscreen' })}
    >
      {isFullscreen ? exitFullscreenIcon() : enterFullscreenIcon()}
    </button>
  </div>
)

export const defaultTitleBarView = <Item,>({
  item,
  actions,
  config,
  dispatch,
}: TitleBarArg<Item>) => (
  <header
    data-gallery-title-bar=''
    className='relative flex items-center gap-2 pt-[max(env(safe-area-inset-top),0.5rem)] pr-[max(env(safe-area-inset-right),0.5rem)] pb-2 pl-[max(env(safe-area-inset-left),0.5rem)] text-white'
  >
    <button
      type='button'
      aria-label='Close'
      title='Close'
      data-gallery-close=''
      className={iconButtonClass}
      onClick={() => dispatch({ _tag: 'Close' })}
    >
      {closeIcon()}
    </button>
    <div className='min-w-0 flex-1'>
      <p data-gallery-title='' className='truncate font-medium'>
        {config.item.name(item)}
      </p>
      {pipe(
        config.item.date(item),
        O.fold(
          () => null,
          (date) => <p className='truncate text-sm text-neutral-400'>{date}</p>,
        ),
      )}
    </div>
    {actions}
  </header>
)

// Beside the item, for a mouse. A finger swipes, so on a touch screen they
// are out of sight but still there for a screen reader, which cannot swipe,
// and they show while a keyboard focuses them (a tablet with a keyboard).
export const defaultSlideButtonView = ({
  dir,
  isEnabled,
  onClick,
}: SlideButtonArg) => (
  <button
    type='button'
    aria-label={dir === 'Prev' ? 'Previous' : 'Next'}
    title={dir === 'Prev' ? 'Previous' : 'Next'}
    data-gallery-slide-button={dir}
    disabled={!isEnabled}
    onClick={onClick}
    className={cn(
      'absolute top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-0 pointer-coarse:not-focus-visible:sr-only',
      dir === 'Prev'
        ? 'left-[max(env(safe-area-inset-left),0.75rem)]'
        : 'right-[max(env(safe-area-inset-right),0.75rem)]',
    )}
  >
    {chevronIcon(dir)}
  </button>
)

export const defaultThumbnailView = <Item,>({
  item,
  kind,
  isCurrent,
  attrs,
  config,
}: ThumbnailArg<Item>) => (
  <button
    type='button'
    {...attrs}
    aria-label={config.item.name(item)}
    title={config.item.name(item)}
    className={cn(
      'flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-neutral-800 text-[10px] font-medium text-neutral-300 uppercase',
      isCurrent
        ? 'ring-2 ring-white'
        : 'opacity-60 hover:opacity-100 focus-visible:opacity-100',
    )}
  >
    {pipe(
      config.item.thumbnailUrl(item),
      O.fold(
        () => <span className='px-1 text-center break-all'>{kind}</span>,
        (url) => (
          <img
            src={url}
            alt=''
            draggable={false}
            loading='lazy'
            className='size-full object-cover'
          />
        ),
      ),
    )}
  </button>
)

// The thumbnails, from a medium width; a phone shows the counter instead
export const defaultCarouselView = <Item,>({
  thumbnails,
}: CarouselArg<Item>) => (
  <div
    data-gallery-carousel=''
    className='relative hidden overflow-x-auto pb-[env(safe-area-inset-bottom)] [scrollbar-width:none] md:block'
  >
    <div className='mx-auto flex w-fit gap-2 p-2'>{thumbnails}</div>
  </div>
)

export const defaultCounterView = ({ index, count }: CounterArg) => (
  <p
    data-gallery-counter=''
    className='relative pt-2 pb-[max(env(safe-area-inset-bottom),0.75rem)] text-center text-sm text-neutral-300 md:hidden'
  >
    {index + 1} of {count}
  </p>
)

// The link of the current item, in the fullscreen controls (with
// `showLinkInFullscreen`). Long links wrap; the text stays selectable, so
// the whole link can be copied. A `data:` or `blob:` URL is no link: its
// text says so (`config.linkTexts`).
export type ItemLinkProps = { caption: LinkCaption }

export const ItemLinkPropsEq: EqClass.Eq<ItemLinkProps> =
  EqClass.struct<ItemLinkProps>({ caption: LinkCaptionEq })

export const ItemLink = ({ caption }: ItemLinkProps) => (
  <p
    data-gallery-link=''
    data-gallery-no-gesture=''
    className='line-clamp-3 px-2 text-xs break-all text-neutral-300 select-text'
    title={caption.text}
  >
    {pipe(
      caption.href,
      O.fold(
        () => <span className='italic'>{caption.text}</span>,
        (href) => (
          <a
            href={href}
            target='_blank'
            rel='noreferrer'
            className='underline underline-offset-2'
          >
            {caption.text}
          </a>
        ),
      ),
    )}
  </p>
)

// Re-renders only when the caption changes (another item)
export const ItemLinkMemo = memo(ItemLink, ItemLinkPropsEq.equals)

// Over the item in fullscreen, inside the safe area; shown by a tap
export const defaultFullscreenControlsView = <Item,>({
  item,
  index,
  count,
  isShown,
  link,
  config,
  dispatch,
}: FullscreenControlsArg<Item>) => (
  <div
    data-gallery-fullscreen-controls={isShown ? 'shown' : 'hidden'}
    // A tap on the bar shows or hides the controls; it is not beside the
    // item
    data-gallery-content=''
    // Hidden, it stays for a keyboard and a screen reader: it shows while
    // the focus is in it
    className={cn(
      'absolute inset-x-0 top-0 flex flex-col gap-1 bg-black/60 pt-[max(env(safe-area-inset-top),0.5rem)] pr-[max(env(safe-area-inset-right),0.5rem)] pb-2 pl-[max(env(safe-area-inset-left),0.5rem)] text-white transition-opacity duration-150',
      isShown
        ? 'opacity-100'
        : 'pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100',
    )}
  >
    <div className='flex items-center gap-2'>
      <button
        type='button'
        aria-label='Exit fullscreen'
        title='Exit fullscreen'
        data-gallery-exit-fullscreen=''
        className={iconButtonClass}
        onClick={() => dispatch({ _tag: 'ExitFullscreen' })}
      >
        {exitFullscreenIcon()}
      </button>
      <p className='min-w-0 flex-1 truncate text-sm'>
        {config.item.name(item)}
      </p>
      <p className='shrink-0 pr-2 text-sm text-neutral-300'>
        {index + 1} of {count}
      </p>
    </div>
    {pipe(
      link,
      O.fold(
        () => null,
        (caption) => <ItemLinkMemo caption={caption} />,
      ),
    )}
  </div>
)

// Renderers
// ---------------------------------

const downloadLink = <Item,>(
  { item, config }: RendererArg<Item>,
  className: string,
  label: string,
) =>
  pipe(
    config.item.download(item),
    O.fold(
      () => null,
      (download) => (
        <a
          href={download.url}
          download={download.fileName}
          className={className}
        >
          {downloadIcon('size-5')}
          {label}
        </a>
      ),
    ),
  )

const cardClass =
  'flex w-[min(24rem,calc(100%-2rem))] flex-col items-center gap-3 rounded-xl bg-neutral-900 p-6 text-center text-white'

const cardButtonClass =
  'inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-medium text-neutral-900 hover:bg-neutral-200'

// A card with the item's name, size and download: the fallback for any
// kind, and what a media item shows when it failed to load
export const fileRenderer = <Item,>(arg: RendererArg<Item>) => {
  const { item, config, load } = arg
  return (
    <div data-gallery-content='' data-gallery-file='' className={cardClass}>
      {fileIcon('size-12 text-neutral-400')}
      <p className='w-full font-medium break-words'>{config.item.name(item)}</p>
      {pipe(
        config.item.size(item),
        O.fold(
          () => null,
          (size) => (
            <p className='text-sm text-neutral-400'>{formatBytes(size)}</p>
          ),
        ),
      )}
      {load._tag === 'Failed' && (
        <p className='text-sm text-neutral-400'>
          This file could not be shown.
        </p>
      )}
      {downloadLink(arg, cardButtonClass, 'Download')}
    </div>
  )
}

// Fitted to the slot, zoomable: the zoom layer is the slot's size and the
// picture is capped by it on both axes, so scale 1 is "fit to the screen"
export const imageRenderer = <Item,>(arg: RendererArg<Item>) => {
  const { item, config, load, dispatch, zoomLayer } = arg
  const id = config.item.id(item)
  return load._tag === 'Failed' ? (
    fileRenderer(arg)
  ) : (
    <div
      {...zoomLayer}
      className='gallery-zoom-layer flex size-full items-center justify-center'
    >
      <img
        src={config.item.url(item)}
        alt={config.item.name(item)}
        draggable={false}
        data-gallery-content=''
        data-gallery-zoom-content=''
        className='gallery-image max-h-full max-w-full object-contain select-none'
        onLoad={() =>
          load._tag === 'Loaded'
            ? undefined
            : dispatch({ _tag: 'MediaLoaded', id })
        }
        onError={() => dispatch({ _tag: 'MediaFailed', id })}
      />
    </div>
  )
}

// The browser's own player; its controls keep their gestures except a
// swipe, and the poster is the thumbnail. Until its data or its poster
// arrive the browser gives it no size: a minimal one keeps a tap on it from
// landing beside the item (which would close the gallery).
export const videoRenderer = <Item,>(arg: RendererArg<Item>) => {
  const { item, config, load, dispatch } = arg
  const id = config.item.id(item)
  return load._tag === 'Failed' ? (
    fileRenderer(arg)
  ) : (
    <video
      key={id}
      src={config.item.url(item)}
      poster={O.toUndefined(config.item.thumbnailUrl(item))}
      controls
      playsInline
      preload='metadata'
      data-gallery-content=''
      className='max-h-full min-h-[min(12rem,100%)] max-w-full min-w-[min(20rem,100%)] bg-black'
      onLoadedMetadata={() =>
        load._tag === 'Loaded'
          ? undefined
          : dispatch({ _tag: 'MediaLoaded', id })
      }
      onError={() => dispatch({ _tag: 'MediaFailed', id })}
    />
  )
}

export const audioRenderer = <Item,>(arg: RendererArg<Item>) => {
  const { item, config, load, dispatch } = arg
  const id = config.item.id(item)
  return load._tag === 'Failed' ? (
    fileRenderer(arg)
  ) : (
    <div data-gallery-content='' className={cardClass}>
      <p className='w-full font-medium break-words'>{config.item.name(item)}</p>
      <audio
        src={config.item.url(item)}
        controls
        preload='metadata'
        className='w-full'
        onLoadedMetadata={() =>
          load._tag === 'Loaded'
            ? undefined
            : dispatch({ _tag: 'MediaLoaded', id })
        }
        onError={() => dispatch({ _tag: 'MediaFailed', id })}
      />
    </div>
  )
}

// The browser's PDF viewer. Only the current slot loads it (a viewer is
// heavy, above all on a phone); iPhone Safari shows the first page only,
// so the bar below opens the whole file. Swipes don't reach the gallery
// from inside a frame: the buttons and keys still move.
export const pdfRenderer = <Item,>(arg: RendererArg<Item>) => {
  const { item, config, slot } = arg
  return slot !== 'Current' ? (
    fileRenderer(arg)
  ) : (
    <div data-gallery-content='' className='flex size-full flex-col'>
      {/* Not sandboxed: browsers refuse to show a PDF in a sandboxed frame */}
      {/* eslint-disable-next-line react-dom/no-missing-iframe-sandbox */}
      <iframe
        src={config.item.url(item)}
        title={config.item.name(item)}
        className='min-h-0 w-full flex-1 border-0 bg-white'
      />
      <div className='flex justify-center gap-2 p-2'>
        <a
          href={config.item.url(item)}
          target='_blank'
          rel='noreferrer'
          className={cardButtonClass}
        >
          Open
        </a>
        {downloadLink(arg, cardButtonClass, 'Download')}
      </div>
    </div>
  )
}

// The first `textLimitBytes` of a text file, fetched by the gallery
export const textRenderer = <Item,>(arg: RendererArg<Item>) => {
  const { load, config } = arg
  switch (load._tag) {
    case 'Idle':
    case 'Loading':
    case 'Loaded':
      return (
        <p data-gallery-content='' className='text-sm text-neutral-300'>
          Loading…
        </p>
      )
    case 'Failed':
      // The app's own file card, like any other file
      return (config.ui?.renderers?.file ?? fileRenderer)(arg)
    case 'LoadedText':
      return (
        <div
          data-gallery-content=''
          data-gallery-text=''
          className='gallery-text size-full overflow-auto overscroll-contain px-[max(env(safe-area-inset-left),1rem)] py-4'
        >
          <pre className='mx-auto w-fit max-w-full rounded-lg bg-neutral-900 p-4 font-mono text-sm break-words whitespace-pre-wrap text-neutral-100'>
            {load.text}
          </pre>
          {load.isPartial && (
            <div className='mx-auto flex max-w-full flex-col items-center gap-2 p-4 text-sm text-neutral-300'>
              <p>
                Showing the first {formatBytes(config.textLimitBytes)} of the
                file.
              </p>
              {downloadLink(arg, cardButtonClass, 'Download the whole file')}
            </div>
          )}
        </div>
      )
  }
}

export const defaultRenderers = {
  image: imageRenderer,
  video: videoRenderer,
  audio: audioRenderer,
  pdf: pdfRenderer,
  text: textRenderer,
  file: fileRenderer,
} satisfies Record<BuiltinKind, Renderer<unknown>>
