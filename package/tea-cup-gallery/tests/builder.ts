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
import * as O from 'fp-ts/Option'

import * as Gallery from '../src'

// Shared builders of the tests: items with an id, a config, open models

export type Item = { id: string; mime: string }

export const item = (id: string, mime = 'image/jpeg'): Item => ({ id, mime })

export const items = (...ids: string[]): Item[] => ids.map((id) => item(id))

export const config = (
  overrides: Partial<Gallery.Config<Item>> = {},
): Gallery.Config<Item> => ({
  ...Gallery.defaultConfig<Item>(
    'test',
    {
      id: (i) => i.id,
      name: (i) => i.id,
      date: () => O.none,
      url: (i) => `/${i.id}`,
      thumbnailUrl: () => O.none,
      size: () => O.none,
      download: () => O.none,
    },
    { equals: (x, y) => x.id === y.id },
    (i) => Gallery.kindFromMime(i.mime),
  ),
  ...overrides,
})

// Runs the messages in order, keeping the last model
export const run = (
  model: Gallery.Model<Item>,
  ...msgs: Gallery.Msg<Item>[]
): Gallery.Model<Item> =>
  msgs.reduce((m, msg) => Gallery.update(msg, m)[0], model)

// A gallery open on `current` among `all`
export const openOn = (
  all: Item[],
  current: Item,
  overrides: Partial<Gallery.Config<Item>> = {},
): Gallery.Model<Item> =>
  run(Gallery.defaultModel(config(overrides)), {
    _tag: 'Open',
    items: all,
    current,
  })

export const shownOf = (model: Gallery.Model<Item>): Gallery.Shown<Item> => {
  if (model.gallery._tag === 'Open') {
    return model.gallery.shown
  } else {
    throw new Error('the gallery is closed')
  }
}

export const currentId = (model: Gallery.Model<Item>): string =>
  shownOf(model).entries.current.item.id

export const geometry: Gallery.Geometry = {
  viewport: { width: 400, height: 800 },
  content: { width: 400, height: 300 },
}
