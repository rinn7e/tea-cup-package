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
import { describe, expect, it } from 'vitest'

import * as Zoom from '../src/zoom'
import { config, geometry } from './builder'

const zoomConfig = config().zoom

describe('clampZoom', () => {
  it('keeps the scale within 1 and the max', () => {
    expect(
      Zoom.clampZoom({ scale: 0.5, x: 30, y: 30 }, geometry, zoomConfig),
    ).toEqual(Zoom.noZoom)
    expect(
      Zoom.clampZoom({ scale: 9, x: 0, y: 0 }, geometry, zoomConfig).scale,
    ).toBe(4)
  })

  it('keeps the item over the slot', () => {
    // 400 x 300 at 2: 800 x 600 in 400 x 800, overflowing across only
    expect(
      Zoom.clampZoom({ scale: 2, x: 500, y: 100 }, geometry, zoomConfig),
    ).toEqual({ scale: 2, x: 200, y: 0 })
  })
})

describe('zoomAround', () => {
  it('keeps the point under the fingers', () => {
    const at = { x: 100, y: 50 }
    const zoom = Zoom.zoomAround(Zoom.noZoom, 2, at)
    // The point of the item that was at `at` (100, 50 from the center)
    // is now at 2 x (100, 50) + offset
    expect(2 * at.x + zoom.x).toBe(at.x)
    expect(2 * at.y + zoom.y).toBe(at.y)
  })
})

describe('toggleZoom', () => {
  it('zooms in to the double tap scale, and back out', () => {
    const zoomed = Zoom.toggleZoom(
      Zoom.noZoom,
      { x: 0, y: 0 },
      geometry,
      zoomConfig,
    )
    expect(zoomed.scale).toBe(2.5)
    expect(Zoom.isZoomed(zoomed)).toBe(true)
    expect(
      Zoom.toggleZoom(zoomed, { x: 0, y: 0 }, geometry, zoomConfig),
    ).toEqual(Zoom.noZoom)
  })
})

describe('pinchZoom', () => {
  it('scales with the spread of the fingers and moves with their middle', () => {
    const zoom = Zoom.pinchZoom(
      Zoom.noZoom,
      { middle: { x: 0, y: 0 }, spread: 100 },
      { middle: { x: 10, y: 0 }, spread: 200 },
      zoomConfig,
    )
    expect(zoom).toEqual({ scale: 2, x: 10, y: 0 })
  })
})

describe('isAtEdge', () => {
  it('tells when a pan that way can go no further', () => {
    const zoom = { scale: 2, x: -200, y: 0 }
    expect(Zoom.isAtEdge(zoom, geometry, 'Next')).toBe(true)
    expect(Zoom.isAtEdge(zoom, geometry, 'Prev')).toBe(false)
    expect(Zoom.isAtEdge({ ...zoom, x: 0 }, geometry, 'Next')).toBe(false)
  })
})
