import { usePhone } from '../common/usePhone.ts'
import { ThemeSwitch } from './ThemeSwitch.tsx'

// On a phone tab screen the theme switch sits in the screen's own heading row instead of a
// docked top bar; wide screens keep the switch in the toolbar.
export function PhoneThemeSwitch() {
  const phone = usePhone()
  if (!phone) return null
  return <ThemeSwitch />
}
