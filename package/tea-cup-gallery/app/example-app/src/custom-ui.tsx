import * as Gallery from '@rinn7e/tea-cup-gallery'
import {
  chevronIcon,
  closeIcon,
  defaultActionsView,
} from '@rinn7e/tea-cup-gallery/component'
import { cn } from '@rinn7e/tea-cup-prelude'

import { type Sample } from './sample'

// The renderer of the app's own kind, used by both looks
export const paletteRenderer = ({ item }: Gallery.RendererArg<Sample>) =>
  item._tag !== 'Palette' ? (
    <p>Not a palette</p>
  ) : (
    <div
      data-gallery-content=''
      data-test='palette'
      className='flex w-[min(28rem,calc(100%-2rem))] flex-col gap-3 rounded-xl bg-white p-4 text-slate-800'
    >
      <p className='font-semibold'>{item.name}</p>
      <div className='grid grid-cols-3 gap-2'>
        {item.colors.map((color) => (
          <div key={color} className='flex flex-col gap-1'>
            <div
              className='h-16 rounded-lg border border-slate-200'
              style={{ backgroundColor: color }}
            />
            <code className='text-xs text-slate-500'>{color}</code>
          </div>
        ))}
      </div>
    </div>
  )

// A light look, to show every part of the gallery can be replaced
export const customUi: Gallery.Ui<Sample> = {
  backdrop: ({ isFullscreen }) => (
    <div
      className={cn(
        'absolute inset-0',
        isFullscreen ? 'bg-black' : 'bg-stone-100',
      )}
    />
  ),
  titleBar: ({ item, index, count, actions, config, dispatch }) => (
    <header className='relative flex items-center gap-3 border-b border-stone-300 bg-white px-4 pt-[max(env(safe-area-inset-top),0.75rem)] pb-3 text-stone-900'>
      <button
        type='button'
        aria-label='Close'
        data-gallery-close=''
        className='inline-flex size-9 items-center justify-center rounded-md border border-stone-300 hover:bg-stone-100'
        onClick={() => dispatch({ _tag: 'Close' })}
      >
        {closeIcon('size-5')}
      </button>
      <p className='min-w-0 flex-1 truncate font-serif text-lg'>
        {config.item.name(item)}
      </p>
      <p className='text-sm text-stone-500'>
        {index + 1} / {count}
      </p>
      <div className='rounded-md bg-stone-800'>{actions}</div>
    </header>
  ),
  actions: defaultActionsView,
  slideButton: ({ dir, isEnabled, onClick }) => (
    <button
      type='button'
      aria-label={dir === 'Prev' ? 'Previous' : 'Next'}
      data-gallery-slide-button={dir}
      disabled={!isEnabled}
      onClick={onClick}
      className={cn(
        'absolute top-1/2 flex h-20 w-9 -translate-y-1/2 items-center justify-center bg-white text-stone-900 disabled:opacity-0',
        dir === 'Prev'
          ? 'left-0 rounded-r-md border-y border-r border-stone-300'
          : 'right-0 rounded-l-md border-y border-l border-stone-300',
      )}
    >
      {chevronIcon(dir, 'size-5')}
    </button>
  ),
  carousel: ({ thumbnails }) => (
    <div className='relative flex justify-center gap-1.5 overflow-x-auto bg-white px-4 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]'>
      {thumbnails}
    </div>
  ),
  thumbnail: ({ item, isCurrent, attrs, config }) => (
    <button
      type='button'
      {...attrs}
      aria-label={config.item.name(item)}
      className={cn(
        'size-3 shrink-0 rounded-full',
        isCurrent ? 'bg-stone-900' : 'bg-stone-300 hover:bg-stone-500',
      )}
    />
  ),
  // The dots already count
  counter: () => <></>,
}
