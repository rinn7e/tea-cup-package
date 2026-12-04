import type * as Gallery from '@rinn7e/tea-cup-gallery'

import { type Sample } from './sample'

export type Look = 'Default' | 'Custom'

// What the page lets you change; the gallery's config is made from it
export type Settings = {
  look: Look
  wrapAround: boolean
  trackpadSwipe: Gallery.TrackpadSwipe
  swipeDownToDismiss: boolean
  showLinkInFullscreen: boolean
  nativeFullscreen: Gallery.NativeFullscreen
  // The gallery's opt-in `keyboardSub`
  keys: boolean
}

export type Model = {
  gallery: Gallery.Model<Sample>
  settings: Settings
}

export type Msg =
  | { _tag: 'GalleryMsg'; subMsg: Gallery.Msg<Sample> }
  | { _tag: 'OpenSample'; id: string }
  | { _tag: 'SetSettings'; settings: Settings }
