import {
  type CDPSession,
  type Locator,
  type Page,
  expect,
} from '@playwright/test'

// Longer than the 300ms slide and the 250ms wait for a double tap
export const SETTLE_MS = 500

export const gallery = (page: Page): Locator =>
  page.locator('#tea-cup-gallery-example')

export const strip = (page: Page): Locator =>
  page.locator('[data-gallery-strip]')

export const currentSlot = (page: Page): Locator =>
  page.locator('[data-gallery-slot="Current"]')

export const openSample = async (page: Page, id: string) => {
  await page.locator(`[data-test="open-${id}"]`).click()
  await expect(gallery(page)).toBeVisible()
  await expectCurrent(page, id)
}

export const expectCurrent = async (page: Page, id: string) => {
  await expect(gallery(page)).toHaveAttribute('data-current', id)
  await expect(gallery(page)).toHaveAttribute('data-stage', 'Resting')
}

// Where the strip is across now (px), from its computed transform
export const stripOffset = (page: Page): Promise<number> =>
  strip(page).evaluate((element) => {
    const matrix = new DOMMatrix(getComputedStyle(element).transform)
    return matrix.m41
  })

export const stageBox = async (page: Page) => {
  const box = await page.locator('[data-gallery-stage]').boundingBox()
  if (box === null) {
    throw new Error('the gallery is not shown')
  } else {
    return box
  }
}

// Touch
// ---------------------------------

type Point = { x: number; y: number }

// Real touch input of Chromium (the page gets touch pointer events)
export const touchscreen = async (page: Page) => {
  const cdp: CDPSession = await page.context().newCDPSession(page)
  const send = (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    points: Point[],
  ) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id })),
    })
  return {
    down: (...points: Point[]) => send('touchStart', points),
    move: (...points: Point[]) => send('touchMove', points),
    up: () => send('touchEnd', []),
    cancel: () => send('touchCancel', []),
  }
}

export type Touch = Awaited<ReturnType<typeof touchscreen>>

// Moves one finger from `from` by `(dx, dy)` in `steps`, `stepMs` apart,
// without lifting it
export const dragFinger = async (
  page: Page,
  touch: Touch,
  from: Point,
  delta: { dx: number; dy: number },
  options: { steps: number; stepMs: number },
) => {
  await touch.down(from)
  for (let i = 1; i <= options.steps; i++) {
    await page.waitForTimeout(options.stepMs)
    await touch.move({
      x: from.x + (delta.dx * i) / options.steps,
      y: from.y + (delta.dy * i) / options.steps,
    })
  }
}

export const middleOf = async (page: Page): Promise<Point> => {
  const box = await stageBox(page)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

// A point beside the item (on the backdrop of the stage) with a button of
// the page right behind it, to check that a tap there reaches no button
export const besideOverAButton = async (page: Page): Promise<Point> => {
  const point = await page.evaluate(() => {
    const stage = document
      .querySelector('[data-gallery-stage]')!
      .getBoundingClientRect()
    const item = document
      .querySelector(
        '[data-gallery-slot="Current"] [data-gallery-content], [data-gallery-slot="Current"] img',
      )!
      .getBoundingClientRect()
    const inside = (r: DOMRect, x: number, y: number) =>
      x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
    for (const button of document.querySelectorAll('[data-test^="open-"]')) {
      const r = button.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      if (inside(stage, x, y) && !inside(item, x, y)) {
        return { x, y }
      }
    }
    return null
  })
  if (point === null) {
    throw new Error('no button of the page behind the backdrop')
  }
  return point
}
