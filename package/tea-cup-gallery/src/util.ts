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
import * as A from 'fp-ts/Array'
import * as O from 'fp-ts/Option'
import { pipe } from 'fp-ts/function'

import {
  type BuiltinKind,
  type Config,
  type Dir,
  type Entries,
  type Entry,
  type LinkCaption,
  type LinkTexts,
  type Load,
  type Model,
  type Shown,
} from './type'

// DOM ids
// ---------------------------------

export const rootDomId = (id: string): string => `tea-cup-gallery-${id}`

export const stripDomId = (id: string): string => `${rootDomId(id)}-strip`

export const thumbnailDomId = (id: string, itemId: string): string =>
  `${rootDomId(id)}-thumbnail-${itemId}`

// Kinds
// ---------------------------------

// The kind of a MIME type, for a `kindOf` that has one
export const kindFromMime = (mime: string): BuiltinKind => {
  const type = mime.toLowerCase().split(';')[0].trim()
  if (type.startsWith('image/')) {
    return 'image'
  } else if (type.startsWith('video/')) {
    return 'video'
  } else if (type.startsWith('audio/')) {
    return 'audio'
  } else if (type === 'application/pdf') {
    return 'pdf'
  } else if (
    type.startsWith('text/') ||
    type === 'application/json' ||
    type === 'application/xml' ||
    type.endsWith('+json') ||
    type.endsWith('+xml')
  ) {
    return 'text'
  } else {
    return 'file'
  }
}

// A size in bytes for people: `512 B`, `1.5 KB`, `12 MB`
export const formatBytes = (bytes: number): string => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const exponent = Math.min(
    units.length - 1,
    bytes <= 0 ? 0 : Math.floor(Math.log(bytes) / Math.log(1024)),
  )
  const value = bytes / Math.pow(1024, exponent)
  // One decimal under 10, none when it is 0: `1.5 KB`, `8 KB`, `12 MB`
  const shown =
    exponent === 0 || value >= 10 ? Math.round(value) : Number(value.toFixed(1))
  return `${shown} ${units[exponent]}`
}

// The zipper
// ---------------------------------

const idle: Load = { _tag: 'Idle' }

// The items as a zipper on `current`, matched by `item.id`; put first when
// it isn't one of them. Ids are unique in the zipper: of items with the
// same id, the first is kept (the same file posted twice is one item).
export const entriesOf = <Item>(
  config: Config<Item>,
  given: Item[],
  current: Item,
): Entries<Item> => {
  const entry = (item: Item): Entry<Item> => ({ item, load: idle })
  const currentId = config.item.id(current)
  const items = A.uniq<Item>({
    equals: (x, y) => config.item.id(x) === config.item.id(y),
  })(given)
  const index = items.findIndex((item) => config.item.id(item) === currentId)
  if (index < 0) {
    return { before: [], current: entry(current), after: items.map(entry) }
  } else {
    return {
      before: items.slice(0, index).map(entry),
      current: entry(items[index]),
      after: items.slice(index + 1).map(entry),
    }
  }
}

export const allEntries = <Item>(entries: Entries<Item>): Entry<Item>[] => [
  ...entries.before,
  entries.current,
  ...entries.after,
]

export const countOf = <Item>(entries: Entries<Item>): number =>
  entries.before.length + 1 + entries.after.length

// Position of the current item, from 0
export const indexOf = <Item>(entries: Entries<Item>): number =>
  entries.before.length

// The neighbour of the current item: with `wrapAround`, past an end comes
// the other end. A single item has no neighbour.
export const neighbourOf = <Item>(
  entries: Entries<Item>,
  dir: Dir,
  wrapAround: boolean,
): O.Option<Entry<Item>> => {
  if (countOf(entries) < 2) {
    return O.none
  } else if (dir === 'Prev') {
    return pipe(
      A.last(entries.before),
      O.alt(() => (wrapAround ? A.last(entries.after) : O.none)),
    )
  } else {
    return pipe(
      A.head(entries.after),
      O.alt(() => (wrapAround ? A.head(entries.before) : O.none)),
    )
  }
}

export const canGo = <Item>(
  entries: Entries<Item>,
  dir: Dir,
  wrapAround: boolean,
): boolean => O.isSome(neighbourOf(entries, dir, wrapAround))

// The zipper moved one item that way; `none` where there is none
export const step = <Item>(
  entries: Entries<Item>,
  dir: Dir,
  wrapAround: boolean,
): O.Option<Entries<Item>> => {
  const all = allEntries(entries)
  const index = indexOf(entries)
  const target = dir === 'Prev' ? index - 1 : index + 1
  if (countOf(entries) < 2) {
    return O.none
  } else if (target >= 0 && target < all.length) {
    return O.some(zipAt(all, target))
  } else if (wrapAround) {
    return O.some(zipAt(all, target < 0 ? all.length - 1 : 0))
  } else {
    return O.none
  }
}

const zipAt = <Item>(all: Entry<Item>[], index: number): Entries<Item> => ({
  before: all.slice(0, index),
  current: all[index],
  after: all.slice(index + 1),
})

// The zipper on the item with this id; `none` if there is none
export const focusId = <Item>(
  config: Config<Item>,
  entries: Entries<Item>,
  id: string,
): O.Option<Entries<Item>> => {
  const all = allEntries(entries)
  const index = all.findIndex((entry) => config.item.id(entry.item) === id)
  return index < 0 ? O.none : O.some(zipAt(all, index))
}

// Changes the load of the item with this id, wherever it is
export const modifyLoad =
  <Item>(config: Config<Item>, id: string, f: (load: Load) => Load) =>
  (entries: Entries<Item>): Entries<Item> => {
    const go = (entry: Entry<Item>): Entry<Item> =>
      config.item.id(entry.item) === id
        ? { ...entry, load: f(entry.load) }
        : entry
    return {
      before: entries.before.map(go),
      current: go(entries.current),
      after: entries.after.map(go),
    }
  }

// The entries on screen: the current one and its neighbours
export const visibleEntries = <Item>(
  entries: Entries<Item>,
  wrapAround: boolean,
): Entry<Item>[] => [
  entries.current,
  ...A.fromOption(neighbourOf(entries, 'Prev', wrapAround)),
  ...A.fromOption(neighbourOf(entries, 'Next', wrapAround)),
]

// The model
// ---------------------------------

export const isOpen = <Item>(model: Model<Item>): boolean =>
  model.gallery._tag === 'Open'

export const getShown = <Item>(model: Model<Item>): O.Option<Shown<Item>> =>
  model.gallery._tag === 'Open' ? O.some(model.gallery.shown) : O.none

// The item shown, if the gallery is open
export const currentItem = <Item>(model: Model<Item>): O.Option<Item> =>
  pipe(
    getShown(model),
    O.map((shown) => shown.entries.current.item),
  )

// The entries as the user sees them: during a slide, its target is already
// the one the title and the counter name
export const targetEntries = <Item>(
  config: Config<Item>,
  shown: Shown<Item>,
): Entries<Item> =>
  shown.stage._tag === 'Sliding'
    ? pipe(
        step(shown.entries, shown.stage.dir, config.wrapAround),
        O.getOrElse(() => shown.entries),
      )
    : shown.entries

export const isFullscreen = <Item>(shown: Shown<Item>): boolean =>
  shown.fullscreen._tag === 'On'

// Links
// ---------------------------------

// What the URL of an item is as a link: a real one, the item itself inside
// the page (a `data:` URL), or none (a `blob:` URL of a local file, no URL)
export type UrlLink =
  | { _tag: 'Url'; url: string }
  | { _tag: 'Embedded'; mediaType: string; isBase64: boolean }
  | { _tag: 'None' }

export const urlLinkOf = (url: string): UrlLink => {
  const trimmed = url.trim()
  if (trimmed.startsWith('data:')) {
    const header = trimmed.slice(5, Math.max(5, trimmed.indexOf(',')))
    const [mediaType, ...params] = header.split(';')
    return {
      _tag: 'Embedded',
      mediaType: mediaType === '' ? 'text/plain' : mediaType,
      isBase64: params.includes('base64'),
    }
  } else if (trimmed === '' || trimmed.startsWith('blob:')) {
    return { _tag: 'None' }
  } else {
    return { _tag: 'Url', url: trimmed }
  }
}

export const defaultLinkTexts: LinkTexts = {
  embedded: ({ mediaType, isBase64 }) =>
    `Embedded ${mediaType.split('/')[0] || 'file'}${isBase64 ? ' (base64)' : ''}, no link`,
  none: 'No link',
}

// The caption the fullscreen shows for an item's URL
export const linkCaptionOf = (texts: LinkTexts, url: string): LinkCaption => {
  const link = urlLinkOf(url)
  switch (link._tag) {
    case 'Url':
      return { text: link.url, href: O.some(link.url) }
    case 'Embedded':
      return { text: texts.embedded(link), href: O.none }
    case 'None':
      return { text: texts.none, href: O.none }
  }
}
