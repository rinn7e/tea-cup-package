import * as Gallery from '@rinn7e/tea-cup-gallery'
import * as EqClass from 'fp-ts/Eq'
import * as O from 'fp-ts/Option'

// The items of the example: files of every kind the gallery knows, and a
// kind of the app's own (a palette, drawn by its own renderer)
export type Sample =
  | {
      _tag: 'File'
      id: string
      name: string
      url: string
      mime: string
      size: number
      date: string
      thumbnail: O.Option<string>
    }
  | {
      _tag: 'Palette'
      id: string
      name: string
      date: string
      colors: string[]
    }

// The samples never change: the id tells them apart
export const SampleEq: EqClass.Eq<Sample> = {
  equals: (x, y) => x.id === y.id,
}

const file = (
  id: string,
  name: string,
  mime: string,
  size: number,
  date: string,
  thumbnail?: string,
): Sample => ({
  _tag: 'File',
  id,
  name,
  url: `samples/${name}`,
  mime,
  size,
  date,
  thumbnail: O.fromNullable(thumbnail && `samples/${thumbnail}`),
})

// A picture drawn here, for the two items without a real link
const drawing = (label: string, color: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">` +
  `<rect width="800" height="600" fill="${color}"/>` +
  `<text x="400" y="300" font-family="sans-serif" font-size="44" fill="white" ` +
  `text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`

const embeddedSvg = drawing('Embedded: a data: URL', '#0f766e')
const localSvg = drawing('Local: a blob: URL', '#9a3412')

// An item inside the page (base64), and one made in the browser, as a
// picked file is before it is uploaded: neither has a link to show
const embeddedUrl = `data:image/svg+xml;base64,${btoa(embeddedSvg)}`
const localUrl = URL.createObjectURL(
  new Blob([localSvg], { type: 'image/svg+xml' }),
)

const inline = (
  id: string,
  name: string,
  url: string,
  size: number,
): Sample => ({
  _tag: 'File',
  id,
  name,
  url,
  mime: 'image/svg+xml',
  size,
  date: '4 Dec 2026',
  thumbnail: O.some(url),
})

export const samples: Sample[] = [
  file(
    'landscape',
    'landscape.jpg',
    'image/jpeg',
    33627,
    '1 Dec 2026',
    'thumb-landscape.jpg',
  ),
  file(
    'portrait',
    'portrait.jpg',
    'image/jpeg',
    23587,
    '1 Dec 2026',
    'thumb-portrait.jpg',
  ),
  file(
    'square',
    'square.png',
    'image/png',
    33626,
    '2 Dec 2026',
    'thumb-square.jpg',
  ),
  file(
    'panorama',
    'panorama.jpg',
    'image/jpeg',
    45742,
    '2 Dec 2026',
    'thumb-panorama.jpg',
  ),
  file(
    'grid',
    'grid.jpg',
    'image/jpeg',
    175409,
    '2 Dec 2026',
    'thumb-grid.jpg',
  ),
  file(
    'small',
    'small.png',
    'image/png',
    11063,
    '3 Dec 2026',
    'thumb-small.jpg',
  ),
  inline('embedded', 'embedded.svg', embeddedUrl, embeddedSvg.length),
  inline('local', 'local.svg', localUrl, localSvg.length),
  file(
    'video',
    'video.mp4',
    'video/mp4',
    312417,
    '3 Dec 2026',
    'thumb-video.jpg',
  ),
  file('audio', 'audio.m4a', 'audio/mp4', 41905, '3 Dec 2026'),
  file('document', 'document.pdf', 'application/pdf', 1186, '3 Dec 2026'),
  file('notes', 'notes.txt', 'text/plain', 28844, '4 Dec 2026'),
  {
    _tag: 'Palette',
    id: 'palette',
    name: 'Evening palette',
    date: '4 Dec 2026',
    colors: ['#0f172a', '#1e3a8a', '#7c3aed', '#db2777', '#f59e0b', '#fde68a'],
  },
  file(
    'archive',
    'archive.bin',
    'application/octet-stream',
    4096,
    '4 Dec 2026',
  ),
  // Not there: the image renderer falls back to the file card
  file('missing', 'missing.jpg', 'image/jpeg', 0, '4 Dec 2026'),
]

export const itemConfig: Gallery.ItemConfig<Sample> = {
  id: (sample) => sample.id,
  name: (sample) => sample.name,
  date: (sample) => O.some(sample.date),
  url: (sample) => (sample._tag === 'File' ? sample.url : ''),
  thumbnailUrl: (sample) =>
    sample._tag === 'File' ? sample.thumbnail : O.none,
  size: (sample) =>
    sample._tag === 'File' && sample.size > 0 ? O.some(sample.size) : O.none,
  download: (sample) =>
    sample._tag === 'File'
      ? O.some({ url: sample.url, fileName: sample.name })
      : O.none,
}

// The app's own kind
export const PALETTE_KIND = 'palette'

export const kindOf = (sample: Sample): Gallery.Kind =>
  sample._tag === 'Palette' ? PALETTE_KIND : Gallery.kindFromMime(sample.mime)
