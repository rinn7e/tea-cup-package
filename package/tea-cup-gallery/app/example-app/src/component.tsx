import * as Gallery from '@rinn7e/tea-cup-gallery'
import { GalleryMemo, fileIcon } from '@rinn7e/tea-cup-gallery/component'
import { cn } from '@rinn7e/tea-cup-prelude'
import * as O from 'fp-ts/Option'
import { pipe } from 'fp-ts/function'
import { type Dispatcher, map } from 'tea-cup-fp'

import { type Sample, kindOf, samples } from './sample'
import { type Look, type Model, type Msg, type Settings } from './type'

const toggle = (
  label: string,
  test: string,
  checked: boolean,
  onChange: (value: boolean) => void,
) => (
  <label className='flex items-center gap-2 text-sm'>
    <input
      type='checkbox'
      data-test={test}
      checked={checked}
      onChange={(e) => onChange(e.currentTarget.checked)}
      className='size-4'
    />
    {label}
  </label>
)

export const view = (dispatch: Dispatcher<Msg>, model: Model) => {
  const settings = model.settings
  const set = (changes: Partial<Settings>) =>
    dispatch({ _tag: 'SetSettings', settings: { ...settings, ...changes } })
  const galleryDispatch = map(
    dispatch,
    (subMsg: Gallery.Msg<Sample>): Msg => ({
      _tag: 'GalleryMsg',
      subMsg,
    }),
  )
  return (
    <main className='mx-auto flex max-w-4xl flex-col gap-6 px-4 pt-[max(env(safe-area-inset-top),1.5rem)] pb-10'>
      <header className='flex flex-col gap-2'>
        <h1 className='text-2xl font-semibold'>tea-cup-gallery</h1>
        <p className='text-slate-600'>
          Tap an item to open the gallery. On a phone, swipe: the items follow
          the finger. Pinch or double tap a picture to zoom, tap it for the
          fullscreen. On a Mac, swipe with two fingers on the trackpad.
        </p>
      </header>

      <section className='flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-3'>
        <div className='flex flex-wrap items-center gap-x-6 gap-y-3'>
          <label className='flex items-center gap-2 text-sm'>
            Look
            <select
              data-test='look'
              value={settings.look}
              onChange={(e) => set({ look: e.currentTarget.value as Look })}
              className='rounded border border-slate-300 px-2 py-1'
            >
              <option value='Default'>Default</option>
              <option value='Custom'>Custom (ui overrides)</option>
            </select>
          </label>
          {toggle('Wrap around', 'wrap-around', settings.wrapAround, (value) =>
            set({ wrapAround: value }),
          )}
          {toggle(
            'Trackpad follows the fingers',
            'trackpad-follow',
            settings.trackpadSwipe === 'Follow',
            (value) => set({ trackpadSwipe: value ? 'Follow' : 'Step' }),
          )}
          {toggle(
            'Swipe down to dismiss',
            'swipe-down',
            settings.swipeDownToDismiss,
            (value) => set({ swipeDownToDismiss: value }),
          )}
          {toggle(
            'Show the link in fullscreen',
            'show-link',
            settings.showLinkInFullscreen,
            (value) => set({ showLinkInFullscreen: value }),
          )}
          {toggle('Keys (keyboardSub)', 'keys', settings.keys, (value) =>
            set({ keys: value }),
          )}
        </div>
        <fieldset className='flex flex-col gap-2 border-t border-slate-200 pt-3 text-sm'>
          <legend className='pt-3 font-medium'>
            Browser fullscreen (nativeFullscreen)
          </legend>
          <div className='grid gap-2 sm:grid-cols-2'>
            {(
              [
                [
                  'Auto',
                  'Auto: also asks the browser (requestFullscreen) where it can. On a desktop it hides the browser bars; in an iOS 26 app view WebKit shows its own banner and swipe down to exit.',
                ],
                [
                  'Never',
                  'Never: the gallery CSS fullscreen only. No system banner, only the gallery gestures.',
                ],
              ] as const
            ).map(([value, text]) => (
              <label
                key={value}
                className={cn(
                  'flex gap-2 rounded-md border p-2',
                  settings.nativeFullscreen === value
                    ? 'border-slate-800 bg-slate-50'
                    : 'border-slate-200',
                )}
              >
                <input
                  type='radio'
                  name='native-fullscreen'
                  data-test={`native-fullscreen-${value}`}
                  checked={settings.nativeFullscreen === value}
                  onChange={() => set({ nativeFullscreen: value })}
                  className='mt-0.5 size-4 shrink-0'
                />
                <span>{text}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </section>

      <ul className='grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4'>
        {samples.map((sample) => (
          <li key={sample.id}>
            <button
              type='button'
              data-test={`open-${sample.id}`}
              onClick={() => dispatch({ _tag: 'OpenSample', id: sample.id })}
              className='flex w-full flex-col overflow-hidden rounded-lg border border-slate-200 bg-white text-left hover:border-slate-400'
            >
              <div className='flex aspect-square w-full items-center justify-center bg-slate-100 text-slate-400'>
                {pipe(
                  sample._tag === 'File' ? sample.thumbnail : O.none,
                  O.fold(
                    () =>
                      sample._tag === 'Palette' ? (
                        <div className='grid size-full grid-cols-3'>
                          {sample.colors.map((color) => (
                            <div
                              key={color}
                              style={{ backgroundColor: color }}
                            />
                          ))}
                        </div>
                      ) : (
                        fileIcon('size-10')
                      ),
                    (url) => (
                      <img
                        src={url}
                        alt=''
                        className='size-full object-cover'
                      />
                    ),
                  ),
                )}
              </div>
              <div className='flex flex-col px-2 py-1.5'>
                <span className='truncate text-sm font-medium'>
                  {sample.name}
                </span>
                <span
                  className={cn(
                    'text-xs text-slate-500',
                    kindOf(sample) === 'palette' && 'text-violet-600',
                  )}
                >
                  {kindOf(sample)}
                </span>
              </div>
            </button>
          </li>
        ))}
      </ul>

      <GalleryMemo model={model.gallery} dispatch={galleryDispatch} />
    </main>
  )
}
