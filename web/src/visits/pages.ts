// The prescription's own page: fetched once, and where its printed row is cut.
import { createContext, useCallback, useEffect, useRef } from 'react'

import type { PrintedMedicineOut } from '../api/types.ts'

type Load = (url: string) => Promise<string>

export const PagesContext = createContext<Load | null>(null)
export const PagesProvider = PagesContext.Provider

export function usePageImages(): Load {
  const held = useRef(new Map<string, Promise<string>>())
  useEffect(() => {
    const pages = held.current
    return () => {
      for (const page of pages.values())
        void page.then((url) => URL.revokeObjectURL(url)).catch(() => undefined)
      pages.clear()
    }
  }, [])
  return useCallback((url: string) => {
    let page = held.current.get(url)
    if (page === undefined) {
      page = fetch(url).then(async (reply) => {
        if (!reply.ok) throw new Error('no page')
        return URL.createObjectURL(await reply.blob())
      })
      page.catch(() => held.current.delete(url))
      held.current.set(url, page)
    }
    return page
  }, [])
}

/** The least and the most a printed row's line box is drawn at. At 16 px a capital is 12 px. */
export const ROW_MIN = 16
const ROW_MAX = 32

export type Place = NonNullable<PrintedMedicineOut['place']>

/** The part of the page to show, and how large, for a box `width` wide showing a page W by H. */
export function cut(place: Place, W: number, H: number, width: number) {
  const tall = place.bottom - place.top
  const top = Math.max(0, place.top - tall * 0.35)
  const bottom = Math.min(1, place.bottom + tall * 0.35)
  const left = Math.max(0, place.left - 0.01)
  const right = Math.min(1, place.right + 0.01)
  const row = tall * H
  const fit = width / ((right - left) * W)
  const scale = Math.min(Math.max(fit, ROW_MIN / row), ROW_MAX / row)
  return {
    box: { width: (right - left) * W * scale, height: (bottom - top) * H * scale },
    page: { width: W * scale, x: -left * W * scale, y: -top * H * scale },
    row: row * scale,
  }
}
