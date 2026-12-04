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
import { describe, expect, it } from 'vitest'

import * as Gallery from '../src'
import * as Util from '../src/util'
import { config, item, items } from './builder'

const abc = Util.entriesOf(config(), items('a', 'b', 'c'), item('a'))
const ids = (entries: Gallery.Entries<{ id: string }>) =>
  Util.allEntries(entries).map((e) => e.item.id)

describe('kindFromMime', () => {
  it('reads the built-in kinds', () => {
    expect(Gallery.kindFromMime('image/png')).toBe('image')
    expect(Gallery.kindFromMime('video/mp4')).toBe('video')
    expect(Gallery.kindFromMime('audio/mpeg')).toBe('audio')
    expect(Gallery.kindFromMime('application/pdf')).toBe('pdf')
    expect(Gallery.kindFromMime('text/plain; charset=utf-8')).toBe('text')
    expect(Gallery.kindFromMime('application/ld+json')).toBe('text')
    expect(Gallery.kindFromMime('application/zip')).toBe('file')
  })
})

describe('formatBytes', () => {
  it('rounds to a readable unit', () => {
    expect(Gallery.formatBytes(512)).toBe('512 B')
    expect(Gallery.formatBytes(1536)).toBe('1.5 KB')
    expect(Gallery.formatBytes(12 * 1024 * 1024)).toBe('12 MB')
  })
})

describe('the zipper', () => {
  it('finds the neighbours, wrapping or not', () => {
    const id = (entry: O.Option<Gallery.Entry<{ id: string }>>) =>
      O.toUndefined(
        O.map((e: Gallery.Entry<{ id: string }>) => e.item.id)(entry),
      )
    expect(id(Util.neighbourOf(abc, 'Prev', true))).toBe('c')
    expect(id(Util.neighbourOf(abc, 'Prev', false))).toBeUndefined()
    expect(id(Util.neighbourOf(abc, 'Next', false))).toBe('b')
  })

  it('has no neighbour for a single item', () => {
    const one = Util.entriesOf(config(), [item('a')], item('a'))
    expect(Util.neighbourOf(one, 'Next', true)).toEqual(O.none)
    expect(Util.step(one, 'Next', true)).toEqual(O.none)
  })

  it('steps and wraps, keeping the order', () => {
    const back = Util.step(abc, 'Prev', true)
    expect(O.map((e: typeof abc) => e.current.item.id)(back)).toEqual(
      O.some('c'),
    )
    expect(O.map(ids)(back)).toEqual(O.some(['a', 'b', 'c']))
    expect(Util.step(abc, 'Prev', false)).toEqual(O.none)
  })

  it('focuses an item by id', () => {
    const focused = Util.focusId(config(), abc, 'c')
    expect(O.map((e: typeof abc) => Util.indexOf(e))(focused)).toEqual(
      O.some(2),
    )
    expect(Util.focusId(config(), abc, 'z')).toEqual(O.none)
  })
})

describe('the items', () => {
  it('keeps the first of items with the same id', () => {
    const twice = [item('x'), item('y'), item('x', 'image/png')]
    const entries = Util.entriesOf(config(), twice, item('y'))
    expect(Util.allEntries(entries).map((e) => e.item)).toEqual([
      item('x'),
      item('y'),
    ])
  })
})

describe('the link caption', () => {
  const texts = Gallery.defaultLinkTexts

  it('shows a real link', () => {
    expect(
      Gallery.linkCaptionOf(texts, 'https://example.org/photo.jpg'),
    ).toEqual({
      text: 'https://example.org/photo.jpg',
      href: O.some('https://example.org/photo.jpg'),
    })
  })

  it('says an embedded item has no link', () => {
    expect(
      Gallery.linkCaptionOf(texts, 'data:image/png;base64,iVBORw0KGgo='),
    ).toEqual({ text: 'Embedded image (base64), no link', href: O.none })
    expect(Gallery.linkCaptionOf(texts, 'data:,hello').text).toBe(
      'Embedded text, no link',
    )
  })

  it('says a local file or a missing URL has no link', () => {
    for (const url of ['blob:https://example.org/1234-abcd', '', '  ']) {
      expect(Gallery.linkCaptionOf(texts, url)).toEqual({
        text: 'No link',
        href: O.none,
      })
    }
  })

  it('takes the texts of the config', () => {
    const own: Gallery.LinkTexts = {
      embedded: ({ mediaType }) => `Inside the page (${mediaType})`,
      none: 'Not uploaded',
    }
    expect(Gallery.linkCaptionOf(own, 'data:image/svg+xml,<svg/>').text).toBe(
      'Inside the page (image/svg+xml)',
    )
    expect(Gallery.linkCaptionOf(own, 'blob:x').text).toBe('Not uploaded')
  })
})
