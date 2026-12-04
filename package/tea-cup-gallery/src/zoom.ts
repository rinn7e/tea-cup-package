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
import {
  type Dir,
  type Geometry,
  type Point,
  type Zoom,
  type ZoomConfig,
} from './type'

// The zoom of the current item, as pure functions: `update` and the view's
// live gestures use the same ones. The zoom layer is the size of its slot,
// transformed around its center by `translate(x, y) scale(scale)`, and the
// item is fitted and centered in it. Points are relative to that center.

export const noZoom: Zoom = { scale: 1, x: 0, y: 0 }

// Scales this close to 1 are the fitted item (float noise of a pinch)
const FIT_EPSILON = 0.01

export const isZoomed = (zoom: Zoom): boolean => zoom.scale > 1 + FIT_EPSILON

// How far the center may move from the slot's center at this scale, so the
// item never leaves a gap at an edge it overflows (and stays centered
// along an axis it doesn't fill)
export const maxOffset = (geometry: Geometry, scale: number): Point => ({
  x: Math.max(
    0,
    (geometry.content.width * scale - geometry.viewport.width) / 2,
  ),
  y: Math.max(
    0,
    (geometry.content.height * scale - geometry.viewport.height) / 2,
  ),
})

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

// The zoom brought back into its limits: the scale within `[1, maxScale]`,
// the item over the slot
export const clampZoom = (
  zoom: Zoom,
  geometry: Geometry,
  config: ZoomConfig,
): Zoom => {
  const scale = clamp(zoom.scale, 1, config.maxScale)
  if (scale <= 1 + FIT_EPSILON) {
    return noZoom
  } else {
    const max = maxOffset(geometry, scale)
    return {
      scale,
      x: clamp(zoom.x, -max.x, max.x),
      y: clamp(zoom.y, -max.y, max.y),
    }
  }
}

// The zoom at a new scale that keeps the point `at` where it is on screen
export const zoomAround = (zoom: Zoom, scale: number, at: Point): Zoom => {
  const ratio = scale / zoom.scale
  return {
    scale,
    x: at.x - (at.x - zoom.x) * ratio,
    y: at.y - (at.y - zoom.y) * ratio,
  }
}

export const panBy = (zoom: Zoom, dx: number, dy: number): Zoom => ({
  ...zoom,
  x: zoom.x + dx,
  y: zoom.y + dy,
})

// A pinch from its start: the fingers' spread scales the zoom around where
// they started, and their middle moves it
export const pinchZoom = (
  base: Zoom,
  start: { middle: Point; spread: number },
  now: { middle: Point; spread: number },
  config: ZoomConfig,
): Zoom => {
  // A little past the limits while the fingers are down, as iOS does; the
  // release clamps it
  const scale = clamp(
    (base.scale * now.spread) / Math.max(1, start.spread),
    0.75,
    config.maxScale * 1.5,
  )
  return panBy(
    zoomAround(base, scale, start.middle),
    now.middle.x - start.middle.x,
    now.middle.y - start.middle.y,
  )
}

// A double tap: back to the fitted item, or in to `doubleTapScale` at the
// tapped point
export const toggleZoom = (
  zoom: Zoom,
  at: Point,
  geometry: Geometry,
  config: ZoomConfig,
): Zoom =>
  isZoomed(zoom)
    ? noZoom
    : clampZoom(zoomAround(zoom, config.doubleTapScale, at), geometry, config)

// Whether a zoomed item can't pan any further the way a swipe toward `dir`
// moves it (a finger moving left, toward the next item, shows more of the
// item's right side), so the swipe takes over, as in iOS Photos
export const isAtEdge = (zoom: Zoom, geometry: Geometry, dir: Dir): boolean => {
  const max = maxOffset(geometry, zoom.scale)
  return dir === 'Next' ? zoom.x <= -max.x + 0.5 : zoom.x >= max.x - 0.5
}

export const zoomTransform = (zoom: Zoom): string =>
  `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`
