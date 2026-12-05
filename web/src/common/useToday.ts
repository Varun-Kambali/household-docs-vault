// Today's date as YYYY-MM-DD in the Mac's own day, which moves on at local midnight and when a
// tab comes back to the front, so a screen left open overnight does not keep yesterday.
import { useState } from 'react'

import { todayIso } from '../coming/dates.ts'
import { useWake } from './useWake.ts'

export function useToday(): string {
  const [today, setToday] = useState(() => todayIso())
  useWake(() => setToday(todayIso()))
  return today
}
