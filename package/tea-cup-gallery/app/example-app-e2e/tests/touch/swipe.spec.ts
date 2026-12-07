import { type Page, expect, test } from '@playwright/test'

import {
  SETTLE_MS,
  type Touch,
  besideOverAButton,
  currentSlot,
  dragFinger,
  expectCurrent,
  gallery,
  middleOf,
  openSample,
  stageBox,
  stripOffset,
  touchscreen,
} from '../helpers'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

// Two fingers spread from the middle: the picture zooms in
const pinchOut = async (
  page: Page,
  touch: Touch,
  { x, y }: { x: number; y: number },
  steps = 8,
) => {
  await touch.down({ x: x - 30, y }, { x: x + 30, y })
  for (let i = 1; i <= steps; i++) {
    await page.waitForTimeout(30)
    await touch.move({ x: x - 30 - i * 15, y }, { x: x + 30 + i * 15, y })
  }
  await touch.up()
  await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
}

// The scale and offset of the picture on screen
const zoomOf = (page: Page) =>
  currentSlot(page)
    .locator('[data-gallery-zoom-layer]')
    .evaluate((element) => {
      const matrix = new DOMMatrix(getComputedStyle(element).transform)
      return { scale: matrix.a, x: matrix.m41 }
    })

test.describe('a swipe follows the finger', () => {
  test('a short slow swipe follows, then springs back', async ({ page }) => {
    await openSample(page, 'landscape')
    const touch = await touchscreen(page)
    const from = await middleOf(page)
    await dragFinger(
      page,
      touch,
      from,
      { dx: -40, dy: 0 },
      {
        steps: 8,
        stepMs: 40,
      },
    )
    // Under the finger: the strip moved with it, and the next item comes in
    await expect.poll(() => stripOffset(page)).toBeCloseTo(-40, 0)
    await expect(gallery(page)).toHaveAttribute('data-stage', 'Dragging')
    await touch.up()
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'landscape')
    expect(await stripOffset(page)).toBe(0)
  })

  test('a long swipe moves on', async ({ page }) => {
    await openSample(page, 'landscape')
    const touch = await touchscreen(page)
    const box = await stageBox(page)
    const from = await middleOf(page)
    await dragFinger(
      page,
      touch,
      from,
      { dx: -box.width * 0.4, dy: 0 },
      {
        steps: 10,
        stepMs: 40,
      },
    )
    expect(await stripOffset(page)).toBeLessThan(-box.width * 0.3)
    await touch.up()
    await expectCurrent(page, 'portrait')
    // Swiping right goes back
    await dragFinger(
      page,
      touch,
      from,
      { dx: box.width * 0.4, dy: 0 },
      {
        steps: 10,
        stepMs: 40,
      },
    )
    await touch.up()
    await expectCurrent(page, 'landscape')
  })

  test('a short flick moves on', async ({ page }) => {
    await openSample(page, 'landscape')
    const touch = await touchscreen(page)
    const from = await middleOf(page)
    await dragFinger(
      page,
      touch,
      from,
      { dx: -45, dy: 0 },
      {
        steps: 3,
        stepMs: 16,
      },
    )
    // Short of the share of the width: only its speed moves it on
    const box = await stageBox(page)
    expect(await stripOffset(page)).toBeGreaterThan(-box.width * 0.15)
    await touch.up()
    await expectCurrent(page, 'portrait')
  })

  test('past an end, the strip resists and springs back', async ({ page }) => {
    await page.locator('[data-test="wrap-around"]').uncheck()
    await openSample(page, 'landscape')
    const touch = await touchscreen(page)
    const from = await middleOf(page)
    await dragFinger(
      page,
      touch,
      from,
      { dx: 200, dy: 0 },
      {
        steps: 10,
        stepMs: 30,
      },
    )
    const offset = await stripOffset(page)
    expect(offset).toBeGreaterThan(0)
    expect(offset).toBeLessThan(150)
    await touch.up()
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'landscape')
    expect(await stripOffset(page)).toBe(0)
  })

  test('a cancelled swipe springs back', async ({ page }) => {
    await openSample(page, 'landscape')
    const touch = await touchscreen(page)
    const box = await stageBox(page)
    await dragFinger(
      page,
      touch,
      await middleOf(page),
      {
        dx: -box.width * 0.4,
        dy: 0,
      },
      { steps: 8, stepMs: 30 },
    )
    await touch.cancel()
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'landscape')
    await expect(gallery(page)).toHaveAttribute('data-stage', 'Resting')
    expect(await stripOffset(page)).toBe(0)
  })

  test('a swipe over a video moves too', async ({ page }) => {
    await openSample(page, 'video')
    const touch = await touchscreen(page)
    const video = await currentSlot(page).locator('video').boundingBox()
    // Above the controls strip
    const from = { x: video!.x + video!.width * 0.8, y: video!.y + 20 }
    await dragFinger(
      page,
      touch,
      from,
      { dx: -video!.width * 0.5, dy: 0 },
      {
        steps: 8,
        stepMs: 30,
      },
    )
    await touch.up()
    await expectCurrent(page, 'audio')
  })

  test('a swipe over a video whose player keeps the touches moves too', async ({
    page,
  }) => {
    await openSample(page, 'video')
    // The native controls of a phone stop the touch and pointer events at
    // the video, before they reach the page
    await currentSlot(page)
      .locator('video')
      .evaluate((video) => {
        for (const type of [
          'touchstart',
          'touchmove',
          'touchend',
          'pointerdown',
          'pointermove',
          'pointerup',
          'pointercancel',
        ]) {
          video.addEventListener(type, (e) => e.stopPropagation())
        }
      })
    const touch = await touchscreen(page)
    const video = await currentSlot(page).locator('video').boundingBox()
    const from = { x: video!.x + video!.width * 0.8, y: video!.y + 20 }
    await dragFinger(
      page,
      touch,
      from,
      { dx: -video!.width * 0.5, dy: 0 },
      {
        steps: 8,
        stepMs: 30,
      },
    )
    await touch.up()
    await expectCurrent(page, 'audio')
  })

  test('a swipe on the timeline of a video seeks, and does not move', async ({
    page,
  }) => {
    await openSample(page, 'video')
    const touch = await touchscreen(page)
    const video = await currentSlot(page).locator('video').boundingBox()
    // On the controls strip at the bottom of the video
    const from = {
      x: video!.x + video!.width * 0.8,
      y: video!.y + video!.height - 10,
    }
    await dragFinger(
      page,
      touch,
      from,
      { dx: -video!.width * 0.5, dy: 0 },
      {
        steps: 8,
        stepMs: 30,
      },
    )
    expect(await stripOffset(page)).toBe(0)
    await touch.up()
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'video')
  })
})

test.describe('a screen reader', () => {
  test('still finds the slide buttons, out of sight', async ({ page }) => {
    await openSample(page, 'landscape')
    const next = page.getByRole('button', { name: 'Next' })
    // Out of sight for a finger, which swipes
    const box = await next.boundingBox()
    expect(box?.width ?? 0).toBeLessThanOrEqual(1)
    // A screen reader activates it with a click, without a pointer
    await next.evaluate((button: HTMLElement) => button.click())
    await expectCurrent(page, 'portrait')
  })

  test('shows a slide button that a keyboard focuses', async ({ page }) => {
    await openSample(page, 'landscape')
    const next = page.getByRole('button', { name: 'Next' })
    // A keyboard on a tablet: Tab through the gallery to the button
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab')
      if (await next.evaluate((button) => button === document.activeElement)) {
        break
      }
    }
    await expect(next).toBeFocused()
    const box = await next.boundingBox()
    expect(box?.width ?? 0).toBeGreaterThan(30)
    // Still beside the item, not pushed into the flow of the page
    const stage = await stageBox(page)
    expect(box!.x).toBeGreaterThan(stage.x + stage.width / 2)
  })
})

test.describe('taps and zoom', () => {
  test('a tap beside the item closes', async ({ page }) => {
    await openSample(page, 'panorama')
    const box = await stageBox(page)
    await page.touchscreen.tap(box.x + box.width / 2, box.y + 30)
    await expect(gallery(page)).toHaveCount(0)
  })

  test('a tap on the picture enters the fullscreen, a swipe does not', async ({
    page,
  }) => {
    await openSample(page, 'portrait')
    const from = await middleOf(page)
    const touch = await touchscreen(page)
    await dragFinger(
      page,
      touch,
      from,
      { dx: -30, dy: 0 },
      {
        steps: 4,
        stepMs: 40,
      },
    )
    await touch.up()
    await page.waitForTimeout(SETTLE_MS)
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Off')
    await page.touchscreen.tap(from.x, from.y)
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', /Native|Css/)
    // In fullscreen, a tap on the picture shows the controls
    await page.touchscreen.tap(from.x, from.y)
    await expect(
      page.locator('[data-gallery-fullscreen-controls]'),
    ).toHaveAttribute('data-gallery-fullscreen-controls', 'shown')
  })

  test('a tap beside the item closes, and reaches nothing behind', async ({
    page,
  }) => {
    await openSample(page, 'panorama')
    const at = await besideOverAButton(page)
    await page.touchscreen.tap(at.x, at.y)
    await expect(gallery(page)).toHaveCount(0)
    // The click of the tap must not open the sample behind it
    await page.waitForTimeout(SETTLE_MS)
    await expect(gallery(page)).toHaveCount(0)
  })

  test('in fullscreen, a tap beside the item leaves it', async ({ page }) => {
    await openSample(page, 'panorama')
    await page.locator('[data-gallery-fullscreen-toggle]').click()
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', /Native|Css/)
    const box = await stageBox(page)
    // Below the wide, short picture
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height - 40)
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Off')
    await expectCurrent(page, 'panorama')
  })

  test('a pinch zooms, then a drag pans instead of swiping', async ({
    page,
  }) => {
    await openSample(page, 'grid')
    const touch = await touchscreen(page)
    const { x, y } = await middleOf(page)
    await touch.down({ x: x - 30, y }, { x: x + 30, y })
    for (let i = 1; i <= 8; i++) {
      await page.waitForTimeout(30)
      await touch.move({ x: x - 30 - i * 15, y }, { x: x + 30 + i * 15, y })
    }
    await touch.up()
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
    const before = await currentSlot(page)
      .locator('[data-gallery-zoom-layer]')
      .evaluate(
        (element) => new DOMMatrix(getComputedStyle(element).transform).m41,
      )
    await dragFinger(
      page,
      touch,
      { x, y },
      { dx: -80, dy: 0 },
      {
        steps: 8,
        stepMs: 30,
      },
    )
    await touch.up()
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'grid')
    const after = await currentSlot(page)
      .locator('[data-gallery-zoom-layer]')
      .evaluate(
        (element) => new DOMMatrix(getComputedStyle(element).transform).m41,
      )
    expect(after).toBeLessThan(before - 40)
  })

  test('a second finger on a pan pinches', async ({ page }) => {
    await openSample(page, 'grid')
    const touch = await touchscreen(page)
    const { x, y } = await middleOf(page)
    // Zoomed in a little, far from the largest scale
    await pinchOut(page, touch, { x, y }, 2)
    await page.waitForTimeout(SETTLE_MS)
    const before = await zoomOf(page)
    // One finger pans, then a second comes down and the two spread
    await touch.down({ x, y })
    await page.waitForTimeout(30)
    await touch.move({ x: x - 10, y })
    await page.waitForTimeout(30)
    await touch.down({ x: x - 10, y }, { x: x + 40, y })
    for (let i = 1; i <= 6; i++) {
      await page.waitForTimeout(30)
      await touch.move({ x: x - 10 - i * 15, y }, { x: x + 40 + i * 15, y })
    }
    await touch.up()
    await page.waitForTimeout(SETTLE_MS)
    expect((await zoomOf(page)).scale).toBeGreaterThan(before.scale * 1.2)
    await expectCurrent(page, 'grid')
  })

  test('a pan the browser cancels keeps where it got to', async ({ page }) => {
    await openSample(page, 'grid')
    const touch = await touchscreen(page)
    const { x, y } = await middleOf(page)
    await pinchOut(page, touch, { x, y })
    await page.waitForTimeout(SETTLE_MS)
    const before = await zoomOf(page)
    await dragFinger(
      page,
      touch,
      { x, y },
      { dx: -80, dy: 0 },
      {
        steps: 8,
        stepMs: 30,
      },
    )
    await touch.cancel()
    await page.waitForTimeout(SETTLE_MS)
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
    expect((await zoomOf(page)).x).toBeLessThan(before.x - 40)
    await expectCurrent(page, 'grid')
  })

  test('a vertical drag over a text scrolls it', async ({ page }) => {
    await openSample(page, 'notes')
    await expect(currentSlot(page).locator('pre')).toBeVisible()
    const touch = await touchscreen(page)
    const from = await middleOf(page)
    await dragFinger(
      page,
      touch,
      from,
      { dx: 0, dy: -200 },
      {
        steps: 10,
        stepMs: 20,
      },
    )
    await touch.up()
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'notes')
    expect(
      await currentSlot(page)
        .locator('[data-gallery-text]')
        .evaluate((element) => element.scrollTop),
    ).toBeGreaterThan(50)
  })
})

test.describe('swipe down to dismiss', () => {
  test('a short drag follows the finger, then springs back', async ({
    page,
  }) => {
    await openSample(page, 'portrait')
    const touch = await touchscreen(page)
    await dragFinger(
      page,
      touch,
      await middleOf(page),
      { dx: 0, dy: 60 },
      {
        steps: 6,
        stepMs: 40,
      },
    )
    await expect(gallery(page)).toHaveAttribute('data-stage', 'Dismissing')
    // The item moved down with the finger, the backdrop fades
    const moved = await currentSlot(page)
      .locator('[data-gallery-dismiss-layer]')
      .evaluate(
        (element) => new DOMMatrix(getComputedStyle(element).transform).m42,
      )
    expect(moved).toBeGreaterThan(40)
    expect(
      Number(
        await page
          .locator('[data-gallery-backdrop-layer]')
          .evaluate((element) => getComputedStyle(element).opacity),
      ),
    ).toBeLessThan(1)
    await touch.up()
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'portrait')
  })

  test('a long drag closes the gallery', async ({ page }) => {
    await openSample(page, 'portrait')
    const touch = await touchscreen(page)
    const box = await stageBox(page)
    await dragFinger(
      page,
      touch,
      await middleOf(page),
      {
        dx: 0,
        dy: box.height * 0.3,
      },
      { steps: 10, stepMs: 40 },
    )
    await touch.up()
    await expect(gallery(page)).toHaveCount(0)
  })

  test('in fullscreen, a long drag leaves the fullscreen', async ({ page }) => {
    await openSample(page, 'portrait')
    await page.locator('[data-gallery-fullscreen-toggle]').click()
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', /Native|Css/)
    const touch = await touchscreen(page)
    const box = await stageBox(page)
    await dragFinger(
      page,
      touch,
      await middleOf(page),
      {
        dx: 0,
        dy: box.height * 0.3,
      },
      { steps: 10, stepMs: 40 },
    )
    await touch.up()
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Off')
    await expectCurrent(page, 'portrait')
  })

  test('turned off, a long drag does nothing', async ({ page }) => {
    await page.locator('[data-test="swipe-down"]').uncheck()
    await openSample(page, 'portrait')
    const touch = await touchscreen(page)
    const box = await stageBox(page)
    await dragFinger(
      page,
      touch,
      await middleOf(page),
      {
        dx: 0,
        dy: box.height * 0.3,
      },
      { steps: 10, stepMs: 40 },
    )
    await touch.up()
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'portrait')
  })

  test('over a zoomed picture, a drag down pans it', async ({ page }) => {
    await openSample(page, 'grid')
    const { x, y } = await middleOf(page)
    await page.touchscreen.tap(x, y)
    await page.waitForTimeout(100)
    await page.touchscreen.tap(x, y)
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
    await page.waitForTimeout(SETTLE_MS)
    const panY = () =>
      currentSlot(page)
        .locator('[data-gallery-zoom-layer]')
        .evaluate(
          (element) => new DOMMatrix(getComputedStyle(element).transform).m42,
        )
    const before = await panY()
    const touch = await touchscreen(page)
    await dragFinger(
      page,
      touch,
      { x, y },
      { dx: 0, dy: 200 },
      {
        steps: 10,
        stepMs: 30,
      },
    )
    // The picture moved down, the item and the backdrop did not
    await expect(
      currentSlot(page).locator('[data-gallery-dismiss-layer]'),
    ).not.toHaveAttribute('data-live', /.*/)
    await touch.up()
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'grid')
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
    // Up to the edge of the picture
    expect(await panY()).toBeGreaterThan(before + 10)
  })

  test('over a text at its top it closes, scrolled it scrolls', async ({
    page,
  }) => {
    await openSample(page, 'notes')
    const text = currentSlot(page).locator('[data-gallery-text]')
    await expect(text).toBeVisible()
    const touch = await touchscreen(page)
    const from = await middleOf(page)
    // Scrolled away from its top: the drag scrolls back up
    await text.evaluate((element) => {
      element.scrollTop = 400
    })
    await dragFinger(
      page,
      touch,
      from,
      { dx: 0, dy: 150 },
      {
        steps: 10,
        stepMs: 30,
      },
    )
    await touch.up()
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'notes')
    expect(await text.evaluate((element) => element.scrollTop)).toBeLessThan(
      400,
    )
    // At its top: the drag closes
    await text.evaluate((element) => {
      element.scrollTop = 0
    })
    const box = await stageBox(page)
    await dragFinger(
      page,
      touch,
      from,
      { dx: 0, dy: box.height * 0.3 },
      {
        steps: 10,
        stepMs: 30,
      },
    )
    await touch.up()
    await expect(gallery(page)).toHaveCount(0)
  })
})
