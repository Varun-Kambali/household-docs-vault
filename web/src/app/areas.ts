// The vault's twelve areas, in the order of `Area` in doctypes.py (a Python test pins the order),
// with the labels the search vocabulary calls them, in sentence case, and the icon each one wears
// in the sidebar (icons.tsx).
import type { IconName } from './icons.tsx'

export const AREAS = [
  { id: 'insurance', label: 'Insurance', icon: 'shield' },
  { id: 'purchases', label: 'Purchases', icon: 'bag' },
  { id: 'identity', label: 'Identity', icon: 'id' },
  { id: 'vehicle', label: 'Vehicle', icon: 'car' },
  { id: 'work', label: 'Work', icon: 'briefcase' },
  { id: 'education', label: 'Education', icon: 'cap' },
  { id: 'tax', label: 'Tax', icon: 'receipt' },
  { id: 'cards', label: 'Cards', icon: 'card' },
  { id: 'medical', label: 'Medical', icon: 'cross' },
  { id: 'property', label: 'Property', icon: 'building' },
  { id: 'rent', label: 'Rent', icon: 'key' },
  { id: 'utilities', label: 'Utilities', icon: 'bolt' },
] as const satisfies ReadonlyArray<{ id: string; label: string; icon: IconName }>

export type AreaId = (typeof AREAS)[number]['id']

export function isAreaId(value: string): value is AreaId {
  return AREAS.some((area) => area.id === value)
}
