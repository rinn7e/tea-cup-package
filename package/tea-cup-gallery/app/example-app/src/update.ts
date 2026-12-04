import * as Gallery from '@rinn7e/tea-cup-gallery'
import * as O from 'fp-ts/Option'
import { pipe } from 'fp-ts/function'
import { Cmd } from 'tea-cup-fp'

import { customUi, paletteRenderer } from './custom-ui'
import {
  PALETTE_KIND,
  type Sample,
  SampleEq,
  itemConfig,
  kindOf,
  samples,
} from './sample'
import { type Model, type Msg, type Settings } from './type'

// The gallery's config for the settings. The app's own kind has a renderer
// in both looks.
export const galleryConfig = (settings: Settings): Gallery.Config<Sample> => {
  const renderers = { [PALETTE_KIND]: paletteRenderer }
  return {
    ...Gallery.defaultConfig('example', itemConfig, SampleEq, kindOf),
    label: 'Sample gallery',
    wrapAround: settings.wrapAround,
    trackpadSwipe: settings.trackpadSwipe,
    swipeDownToDismiss: settings.swipeDownToDismiss,
    showLinkInFullscreen: settings.showLinkInFullscreen,
    nativeFullscreen: settings.nativeFullscreen,
    // Small, so the text sample shows its partial notice
    textLimitBytes: 8 * 1024,
    ui: settings.look === 'Custom' ? { ...customUi, renderers } : { renderers },
  }
}

// The defaults of the package, and the keys on
const initialSettings: Settings = {
  look: 'Default',
  wrapAround: true,
  trackpadSwipe: 'Step',
  swipeDownToDismiss: true,
  showLinkInFullscreen: false,
  nativeFullscreen: 'Auto',
  keys: true,
}

export const init = (): [Model, Cmd<Msg>] => [
  {
    gallery: Gallery.defaultModel(galleryConfig(initialSettings)),
    settings: initialSettings,
  },
  Cmd.none(),
]

const galleryMsg = (subMsg: Gallery.Msg<Sample>): Msg => ({
  _tag: 'GalleryMsg',
  subMsg,
})

const galleryHandler =
  (subMsg: Gallery.Msg<Sample>) =>
  (model: Model): [Model, Cmd<Msg>] => {
    const [gallery, cmd] = Gallery.update(subMsg, model.gallery)
    return [{ ...model, gallery }, cmd.map(galleryMsg)]
  }

export const update = (msg: Msg, model: Model): [Model, Cmd<Msg>] => {
  switch (msg._tag) {
    case 'GalleryMsg':
      return galleryHandler(msg.subMsg)(model)
    case 'OpenSample':
      return pipe(
        O.fromNullable(samples.find((sample) => sample.id === msg.id)),
        O.fold(
          (): [Model, Cmd<Msg>] => [model, Cmd.none()],
          (current) =>
            galleryHandler({ _tag: 'Open', items: samples, current })(model),
        ),
      )
    case 'SetSettings':
      // The config is behaviour only: replaced as a whole
      return [
        {
          settings: msg.settings,
          gallery: { ...model.gallery, config: galleryConfig(msg.settings) },
        },
        Cmd.none(),
      ]
  }
}
