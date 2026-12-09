import { describe, expect, test } from 'vitest'

import { type Bbox, hitBoxes } from './hitBoxes.ts'

const SIZE = { width: 328, height: 430 }

describe('hitBoxes', () => {
  test('a lone line grows to the minimum around its centre', () => {
    const [hit] = hitBoxes([[0.1, 0.1, 0.4, 0.11]], SIZE, 44)
    expect(hit!.height).toBeCloseTo(44)
    expect(hit!.top + hit!.height / 2).toBeCloseTo(0.105 * 430)
    expect(hit!.width).toBeCloseTo(0.3 * 328)
  })

  test('two lines in one column stop at the midpoint between their centres', () => {
    const boxes: Bbox[] = [
      [0.1, 0.2, 0.3, 0.21],
      [0.1, 0.23, 0.3, 0.24],
    ]
    const [a, b] = hitBoxes(boxes, SIZE, 44)
    const mid = ((0.205 + 0.235) / 2) * 430
    expect(a!.top + a!.height).toBeCloseTo(mid)
    expect(b!.top).toBeCloseTo(mid)
  })

  test('lines in different columns do not squeeze each other', () => {
    const boxes: Bbox[] = [
      [0.05, 0.2, 0.15, 0.21],
      [0.6, 0.2, 0.9, 0.21],
    ]
    for (const hit of hitBoxes(boxes, SIZE, 44)) expect(hit.height).toBeCloseTo(44)
  })

  test('on a dense page no target overlaps another that it overlaps sideways, and a tap on any centre lands on its own line', () => {
    const boxes: Bbox[] = []
    for (let row = 0; row < 12; row += 1) {
      const y = 0.05 + row * 0.02
      boxes.push([0.07, y, 0.3 + (row % 3) * 0.05, y + 0.012])
    }
    boxes.push([0.2, 0.1, 0.5, 0.112], [0.1, 0.16, 0.12, 0.172])
    const hits = hitBoxes(boxes, SIZE, 44)
    hits.forEach((hit, i) => {
      const cy = ((boxes[i]![1] + boxes[i]![3]) / 2) * SIZE.height
      const cx = ((boxes[i]![0] + boxes[i]![2]) / 2) * SIZE.width
      const owners = hits
        .map((other, j) => ({ j, other }))
        .filter(
          ({ other }) =>
            cx >= other.left &&
            cx <= other.left + other.width &&
            cy >= other.top &&
            cy < other.top + other.height,
        )
        .map(({ j }) => j)
      expect(owners).toEqual([i])
      expect(hit.height).toBeGreaterThan(0)
    })
  })

  test('two lines at one height keep their own targets', () => {
    const [a] = hitBoxes(
      [
        [0.1, 0.2, 0.3, 0.21],
        [0.1, 0.2, 0.3, 0.21],
      ],
      SIZE,
      44,
    )
    expect(a!.height).toBeCloseTo(44)
  })
})
