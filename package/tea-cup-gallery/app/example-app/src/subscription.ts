import * as Gallery from '@rinn7e/tea-cup-gallery'
import { Sub } from 'tea-cup-fp'

import { type Sample } from './sample'
import { type Model, type Msg } from './type'

export const subscriptions = (model: Model): Sub<Msg> =>
  Sub.batch<Gallery.Msg<Sample>>([
    Gallery.subscriptions(model.gallery),
    model.settings.keys ? Gallery.keyboardSub(model.gallery) : Sub.none(),
  ]).map((subMsg): Msg => ({ _tag: 'GalleryMsg', subMsg }))
