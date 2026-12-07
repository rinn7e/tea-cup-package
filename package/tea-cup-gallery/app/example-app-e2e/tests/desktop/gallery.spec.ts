import { expect, test } from '@playwright/test'

import {
  SETTLE_MS,
  besideOverAButton,
  currentSlot,
  expectCurrent,
  gallery,
  openSample,
  stripOffset,
} from '../helpers'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

test.describe('open and close', () => {
  test('opens on the item, with its title and the thumbnails', async ({
    page,
  }) => {
    await openSample(page, 'square')
    await expect(page.locator('[data-gallery-title]')).toHaveText('square.png')
    await expect(page.locator('[data-gallery-thumbnail]')).toHaveCount(15)
    await expect(
      page.locator('[data-gallery-thumbnail="square"]'),
    ).toHaveAttribute('aria-current', 'true')
    await expect(gallery(page)).toBeFocused()
  })

  test('closes with its button and gives the focus back', async ({ page }) => {
    await openSample(page, 'portrait')
    await page.locator('[data-gallery-close]').click()
    await expect(gallery(page)).toHaveCount(0)
    await expect(page.locator('[data-test="open-portrait"]')).toBeFocused()
  })

  test('closes on a click beside the item', async ({ page }) => {
    await openSample(page, 'panorama')
    // Above the wide, short picture
    const slot = await currentSlot(page).boundingBox()
    await page.mouse.click(slot!.x + slot!.width / 2, slot!.y + 20)
    await expect(gallery(page)).toHaveCount(0)
  })

  test('a click beside the item closes, and reaches nothing behind', async ({
    page,
  }) => {
    await openSample(page, 'panorama')
    const at = await besideOverAButton(page)
    await page.mouse.click(at.x, at.y)
    await expect(gallery(page)).toHaveCount(0)
    await page.waitForTimeout(SETTLE_MS)
    await expect(gallery(page)).toHaveCount(0)
  })

  test('closes on a click beside the item after a press whose release was lost', async ({
    page,
  }) => {
    await openSample(page, 'panorama')
    const slot = await currentSlot(page).boundingBox()
    const x = slot!.x + slot!.width / 2
    const y = slot!.y + 20
    // A press released where the page hears nothing (over a frame)
    await page.evaluate(
      ({ x, y }) => {
        document.elementFromPoint(x, y)?.dispatchEvent(
          new PointerEvent('pointerdown', {
            pointerId: 1,
            pointerType: 'mouse',
            button: 0,
            clientX: x,
            clientY: y,
            bubbles: true,
          }),
        )
      },
      { x, y },
    )
    await page.mouse.click(x, y)
    await expect(gallery(page)).toHaveCount(0)
  })
})

test.describe('moving', () => {
  test('moves with the arrow keys, wrapping around', async ({ page }) => {
    await openSample(page, 'landscape')
    await page.keyboard.press('ArrowRight')
    await expectCurrent(page, 'portrait')
    await page.keyboard.press('ArrowLeft')
    await expectCurrent(page, 'landscape')
    await page.keyboard.press('ArrowLeft')
    await expectCurrent(page, 'missing')
  })

  test('closes with Escape', async ({ page }) => {
    await openSample(page, 'landscape')
    await page.keyboard.press('Escape')
    await expect(gallery(page)).toHaveCount(0)
  })

  test('moves with the slide buttons and the thumbnails', async ({ page }) => {
    await openSample(page, 'landscape')
    await page.locator('[data-gallery-slide-button="Next"]').click()
    await expectCurrent(page, 'portrait')
    await page.locator('[data-gallery-thumbnail="notes"]').click()
    await expectCurrent(page, 'notes')
    await expect(
      page.locator('[data-gallery-thumbnail="notes"]'),
    ).toHaveAttribute('aria-current', 'true')
  })

  test('pauses a playing video that a step takes away', async ({ page }) => {
    await openSample(page, 'video')
    const video = currentSlot(page).locator('video')
    await video.evaluate(async (element: HTMLVideoElement) => {
      element.muted = true
      await element.play()
    })
    await page.locator('[data-gallery-slide-button="Next"]').click()
    await expectCurrent(page, 'audio')
    // The video is still there, beside the current item, but stopped
    await expect
      .poll(() =>
        gallery(page)
          .locator('video')
          .evaluate((element: HTMLVideoElement) => element.paused),
      )
      .toBe(true)
  })

  test('stops at the ends without wrap around', async ({ page }) => {
    await page.locator('[data-test="wrap-around"]').uncheck()
    await openSample(page, 'landscape')
    await expect(
      page.locator('[data-gallery-slide-button="Prev"]'),
    ).toBeDisabled()
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'landscape')
  })
})

test.describe('trackpad', () => {
  // Two fingers across a trackpad: wheel events with a `deltaX`, 16 ms
  // apart. Sent from inside the page, so the spacing is exact: a round trip
  // per event could leave a gap the gallery takes for the end of the
  // gesture.
  const swipeTrackpad = async (
    page: import('@playwright/test').Page,
    deltas: number[],
  ) => {
    const box = await currentSlot(page).boundingBox()
    const x = box!.x + box!.width / 2
    const y = box!.y + box!.height / 2
    await page.evaluate(
      async ({ x, y, deltas }) => {
        const target = document.elementFromPoint(x, y)
        for (const deltaX of deltas) {
          target?.dispatchEvent(
            new WheelEvent('wheel', {
              deltaX,
              clientX: x,
              clientY: y,
              bubbles: true,
              cancelable: true,
            }),
          )
          await new Promise((resolve) => setTimeout(resolve, 16))
        }
      },
      { x, y, deltas },
    )
  }

  test('steps once per swipe by default, never twice', async ({ page }) => {
    await openSample(page, 'landscape')
    // A long swipe: far past the step, and its strip never follows
    await swipeTrackpad(
      page,
      Array.from({ length: 30 }, () => 20),
    )
    expect(await stripOffset(page)).toBe(0)
    await expectCurrent(page, 'portrait')
    await page.waitForTimeout(SETTLE_MS)
    await expectCurrent(page, 'portrait')
  })

  test('with the option, follows the fingers, then moves on past the share', async ({
    page,
  }) => {
    await page.locator('[data-test="trackpad-follow"]').check()
    await openSample(page, 'landscape')
    await swipeTrackpad(
      page,
      Array.from({ length: 12 }, () => 20),
    )
    // Under the fingers: moved left, not on to the next yet
    expect(await stripOffset(page)).toBeLessThan(-100)
    await expect(gallery(page)).toHaveAttribute('data-stage', 'Dragging')
    // The fingers stop: the gesture ends and slides on
    await expectCurrent(page, 'portrait')
  })

  test('with the option, springs back after a short move', async ({ page }) => {
    await page.locator('[data-test="trackpad-follow"]').check()
    await openSample(page, 'landscape')
    await swipeTrackpad(page, [4, 4, 4, 4])
    await page.waitForTimeout(SETTLE_MS + 400)
    await expectCurrent(page, 'landscape')
    expect(await stripOffset(page)).toBe(0)
  })
})

test.describe('zoom and fullscreen', () => {
  test('a click on the picture enters the fullscreen', async ({ page }) => {
    await openSample(page, 'landscape')
    await currentSlot(page).locator('img').click()
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', /Native|Css/)
    await expect(page.locator('[data-gallery-title-bar]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Off')
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement))
      .toBeNull()
    // Escape left the fullscreen only
    await expectCurrent(page, 'landscape')
  })

  test('ctrl + wheel zooms the picture in and out', async ({ page }) => {
    await openSample(page, 'grid')
    const box = await currentSlot(page).locator('img').boundingBox()
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await page.keyboard.down('Control')
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, -40)
    }
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
    await page.waitForTimeout(SETTLE_MS)
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, 60)
    }
    await page.keyboard.up('Control')
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'false')
  })

  test('a wheel pan that goes on through a step leaves the next item fitted', async ({
    page,
  }) => {
    await openSample(page, 'grid')
    const img = currentSlot(page).locator('img')
    await img.dblclick()
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
    const box = await currentSlot(page).boundingBox()
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
    // A trackpad pan with a long tail: the step comes in the middle of it
    for (let i = 0; i < 30; i++) {
      if (i === 4) {
        await page.keyboard.press('ArrowRight')
      } else {
        await page.mouse.wheel(4, 4)
      }
      await page.waitForTimeout(25)
    }
    await expectCurrent(page, 'small')
    await page.waitForTimeout(SETTLE_MS)
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'false')
  })

  test('a mouse drag pans the zoomed picture', async ({ page }) => {
    await openSample(page, 'grid')
    await currentSlot(page).locator('img').dblclick()
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
    await page.waitForTimeout(SETTLE_MS)
    const layer = currentSlot(page).locator('[data-gallery-zoom-layer]')
    const offset = () =>
      layer.evaluate(
        (element) => new DOMMatrix(getComputedStyle(element).transform).m41,
      )
    const before = await offset()
    const box = await currentSlot(page).boundingBox()
    const x = box!.x + box!.width / 2
    const y = box!.y + box!.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 80, y, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(SETTLE_MS)
    expect(await offset()).toBeLessThan(before - 40)
    await expectCurrent(page, 'grid')
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
  })

  test('a pan whose release was lost keeps where it got to', async ({
    page,
  }) => {
    await openSample(page, 'grid')
    await currentSlot(page).locator('img').dblclick()
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
    await page.waitForTimeout(SETTLE_MS)
    const box = await currentSlot(page).boundingBox()
    const x = box!.x + box!.width / 2
    const y = box!.y + box!.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 80, y, { steps: 8 })
    // Its release went where the page hears nothing: the next press comes
    await page.evaluate(
      ({ x, y }) => {
        document.elementFromPoint(x, y)?.dispatchEvent(
          new PointerEvent('pointerdown', {
            pointerId: 1,
            pointerType: 'mouse',
            button: 0,
            clientX: x,
            clientY: y,
            bubbles: true,
          }),
        )
      },
      { x: x - 80, y },
    )
    // The pan is the model's now, not a live value left on the layer
    await expect(
      currentSlot(page).locator('[data-gallery-zoom-layer][data-live]'),
    ).toHaveCount(0)
    await page.mouse.up()
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
  })

  test('a click on a video still loading does not close', async ({ page }) => {
    // The video and its poster never arrive
    await page.route('**/samples/video.mp4', () => undefined)
    await page.route('**/samples/thumb-video.jpg', () => undefined)
    await openSample(page, 'video')
    const video = currentSlot(page).locator('video')
    const box = await video.boundingBox()
    expect(box?.width ?? 0).toBeGreaterThan(100)
    expect(box?.height ?? 0).toBeGreaterThan(60)
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await page.waitForTimeout(SETTLE_MS)
    await expect(gallery(page)).toHaveCount(1)
  })

  test('a double click zooms, and never enters the fullscreen', async ({
    page,
  }) => {
    await openSample(page, 'grid')
    await currentSlot(page).locator('img').dblclick()
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'true')
    await page.waitForTimeout(SETTLE_MS)
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Off')
    await currentSlot(page).locator('img').dblclick()
    await expect(gallery(page)).toHaveAttribute('data-zoomed', 'false')
  })

  test('the fullscreen button and the controls', async ({ page }) => {
    await openSample(page, 'square')
    await page.locator('[data-gallery-fullscreen-toggle]').click()
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Native')
    const controls = page.locator('[data-gallery-fullscreen-controls]')
    await expect(controls).toHaveAttribute(
      'data-gallery-fullscreen-controls',
      'hidden',
    )
    // A click on the picture shows them
    await currentSlot(page).locator('img').click()
    await expect(controls).toHaveAttribute(
      'data-gallery-fullscreen-controls',
      'shown',
    )
    await page.locator('[data-gallery-exit-fullscreen]').click()
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Off')
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement))
      .toBeNull()
  })

  test('a keyboard reaches the controls in fullscreen, which then show', async ({
    page,
  }) => {
    await openSample(page, 'landscape')
    await page.locator('[data-gallery-fullscreen-toggle]').focus()
    await page.keyboard.press('Enter')
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', /Native|Css/)
    const exit = page.locator('[data-gallery-exit-fullscreen]')
    // Tab through the gallery (the slide buttons first) to the exit button
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab')
      if (await exit.evaluate((button) => button === document.activeElement)) {
        break
      }
    }
    await expect(exit).toBeFocused()
    await expect
      .poll(() =>
        page
          .locator('[data-gallery-fullscreen-controls]')
          .evaluate((element) => getComputedStyle(element).opacity),
      )
      .toBe('1')
    await page.keyboard.press('Enter')
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Off')
  })

  test('a click on the controls bar keeps the fullscreen', async ({ page }) => {
    await openSample(page, 'square')
    await page.locator('[data-gallery-fullscreen-toggle]').click()
    await currentSlot(page).locator('img').click()
    const controls = page.locator('[data-gallery-fullscreen-controls]')
    await expect(controls).toHaveAttribute(
      'data-gallery-fullscreen-controls',
      'shown',
    )
    // The name in the bar: a tap on the controls hides them
    await controls.getByText('square.png').click()
    await expect(controls).toHaveAttribute(
      'data-gallery-fullscreen-controls',
      'hidden',
    )
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Native')
  })

  test('after steps in the fullscreen, Escape brings the strip back on the current item', async ({
    page,
  }) => {
    // Narrow enough for the strip to scroll, wide enough to show it
    await page.setViewportSize({ width: 800, height: 800 })
    await openSample(page, 'landscape')
    const ids = await page
      .locator('[data-gallery-thumbnail]')
      .evaluateAll((elements) =>
        elements.map((e) => e.getAttribute('data-gallery-thumbnail') ?? ''),
      )
    const last = ids[ids.length - 1]
    await currentSlot(page).locator('img').click()
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', /Native|Css/)
    // Back past the first item, around to the last one
    for (let i = ids.indexOf('landscape'); i >= 0; i--) {
      await page.keyboard.press('ArrowLeft')
      await expect(gallery(page)).toHaveAttribute('data-stage', 'Resting')
    }
    await expectCurrent(page, last)
    await page.keyboard.press('Escape')
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Off')
    await expect(
      page.locator(`[data-gallery-thumbnail="${last}"]`),
    ).toBeInViewport()
  })

  test('a click beside the item leaves the fullscreen', async ({ page }) => {
    await openSample(page, 'square')
    await page.locator('[data-gallery-fullscreen-toggle]').click()
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Native')
    // Beside the square picture
    await page.mouse.click(5, 300)
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Off')
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement))
      .toBeNull()
    // The gallery stays, on the same item
    await expectCurrent(page, 'square')
  })

  test('without element fullscreen, the CSS one covers the viewport', async ({
    page,
  }) => {
    // As in iPhone Safari
    await page.addInitScript(() => {
      Object.defineProperty(Element.prototype, 'requestFullscreen', {
        value: undefined,
      })
    })
    await page.goto('/')
    await openSample(page, 'portrait')
    await page.locator('[data-gallery-fullscreen-toggle]').click()
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Css')
    const viewport = page.viewportSize()!
    expect(await gallery(page).boundingBox()).toEqual({
      x: 0,
      y: 0,
      width: viewport.width,
      height: viewport.height,
    })
    await expect(page.locator('[data-gallery-backdrop]')).toHaveClass(
      /bg-black/,
    )
    await page.keyboard.press('Escape')
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Off')
  })
})

test.describe('kinds', () => {
  test('renders every kind', async ({ page }) => {
    await openSample(page, 'video')
    await expect(currentSlot(page).locator('video')).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expectCurrent(page, 'audio')
    await expect(currentSlot(page).locator('audio')).toBeAttached()
    await page.keyboard.press('ArrowRight')
    await expectCurrent(page, 'document')
    await expect(currentSlot(page).locator('iframe')).toBeAttached()
    await page.keyboard.press('ArrowRight')
    await expectCurrent(page, 'notes')
    await expect(currentSlot(page).locator('pre')).toContainText('Line   1')
    await expect(currentSlot(page)).toContainText('Showing the first 8 KB')
    await page.keyboard.press('ArrowRight')
    await expectCurrent(page, 'palette')
    await expect(
      currentSlot(page).locator('[data-test="palette"]'),
    ).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expectCurrent(page, 'archive')
    await expect(
      currentSlot(page).locator('[data-gallery-file]'),
    ).toContainText('4 KB')
    await page.keyboard.press('ArrowRight')
    await expectCurrent(page, 'missing')
    // The picture failed: its file card
    await expect(
      currentSlot(page).locator('[data-gallery-file]'),
    ).toContainText('could not be shown')
  })

  test('the custom look replaces the views', async ({ page }) => {
    await page.locator('[data-test="look"]').selectOption('Custom')
    await openSample(page, 'square')
    await expect(gallery(page).locator('header')).toContainText('3 / 15')
    await expect(page.locator('[data-gallery-thumbnail]')).toHaveCount(15)
    await expect(page.locator('[data-gallery-counter]')).toHaveCount(0)
    await page.locator('[data-gallery-thumbnail="landscape"]').click()
    await expectCurrent(page, 'landscape')
  })
})

test.describe('the link in fullscreen', () => {
  const caption = (page: import('@playwright/test').Page) =>
    page.locator('[data-gallery-link]')

  test('is hidden by default', async ({ page }) => {
    await openSample(page, 'landscape')
    await page.locator('[data-gallery-fullscreen-toggle]').click()
    await expect(caption(page)).toHaveCount(0)
  })

  test('shows the link of the item, and follows it', async ({ page }) => {
    await page.locator('[data-test="show-link"]').check()
    await openSample(page, 'landscape')
    await page.locator('[data-gallery-fullscreen-toggle]').click()
    await expect(caption(page)).toHaveText('samples/landscape.jpg')
    await expect(caption(page).locator('a')).toHaveAttribute(
      'href',
      'samples/landscape.jpg',
    )
    await page.keyboard.press('ArrowRight')
    await expect(caption(page)).toHaveText('samples/portrait.jpg')
  })

  test('says when an item has no link', async ({ page }) => {
    await page.locator('[data-test="show-link"]').check()
    await openSample(page, 'embedded')
    await page.locator('[data-gallery-fullscreen-toggle]').click()
    await expect(caption(page)).toHaveText('Embedded image (base64), no link')
    await expect(caption(page).locator('a')).toHaveCount(0)
    await page.keyboard.press('ArrowRight')
    await expectCurrent(page, 'local')
    await expect(caption(page)).toHaveText('No link')
  })
})

test.describe('nativeFullscreen', () => {
  // Counts the calls of `requestFullscreen`
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const original = Element.prototype.requestFullscreen
      Object.assign(window, { fullscreenRequests: 0 })
      Element.prototype.requestFullscreen = function (options) {
        Object.assign(window, {
          fullscreenRequests:
            (window as unknown as { fullscreenRequests: number })
              .fullscreenRequests + 1,
        })
        return original.call(this, options)
      }
    })
    await page.goto('/')
  })

  const requests = (page: import('@playwright/test').Page) =>
    page.evaluate(
      () =>
        (window as unknown as { fullscreenRequests: number })
          .fullscreenRequests,
    )

  test('Auto asks the browser for its fullscreen', async ({ page }) => {
    await openSample(page, 'square')
    await page.locator('[data-gallery-fullscreen-toggle]').click()
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Native')
    expect(await requests(page)).toBe(1)
  })

  test('Never keeps to the CSS fullscreen', async ({ page }) => {
    await page.locator('[data-test="native-fullscreen-Never"]').check()
    await openSample(page, 'square')
    await page.locator('[data-gallery-fullscreen-toggle]').click()
    await expect(gallery(page)).toHaveAttribute('data-fullscreen', 'Css')
    await page.waitForTimeout(SETTLE_MS)
    expect(await requests(page)).toBe(0)
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull()
    const viewport = page.viewportSize()!
    expect(await gallery(page).boundingBox()).toEqual({
      x: 0,
      y: 0,
      width: viewport.width,
      height: viewport.height,
    })
  })
})
