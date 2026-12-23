// "Whose phone is this?": asked once after a sign-in, and again from a paper this phone may not
// change yet. The answer keeps people from changing each other's papers by accident. It is no lock:
// anyone can say another name, and Activity shows that they did.
import { useEffect, useRef, useState } from 'react'

import { api } from '../api/client.ts'
import type { DeviceOut, PersonOut } from '../api/types.ts'
import { Face } from '../common/Person.tsx'
import { Sheet } from '../common/Sheet.tsx'
import { usePersonMarks } from '../common/personColour.ts'
import { usePeopleList } from '../common/usePeopleList.ts'
import {
  closeWhosePhone,
  dropWhosePhone,
  saidWhose,
  usePhoneUnsaid,
  useSession,
} from './useSession.ts'

export function WhosePhone() {
  const unsaid = usePhoneUnsaid()
  const { device, askingWhose } = useSession()
  if (!unsaid || device === null) return null
  return <Asked device={device} open={askingWhose} />
}

// Its own component, so a phone that has said, and the Mac, never read the list of people for it.
function Asked({ device, open }: { device: DeviceOut; open: boolean }) {
  const { people } = usePeopleList()
  // With nobody in the household there is nobody to be, and nothing is held back.
  const nobody = Array.isArray(people) && people.length === 0
  useEffect(() => {
    if (open && nobody) dropWhosePhone()
  }, [open, nobody])
  if (!Array.isArray(people) || nobody) return null
  return (
    <WhoseSheet
      device={device}
      people={people}
      open={open}
      onClose={closeWhosePhone}
      onSaid={saidWhose}
    />
  )
}

export function WhoseSheet({
  device,
  people,
  open,
  onClose,
  onSaid,
  opener,
}: {
  device: DeviceOut
  people: PersonOut[]
  open: boolean
  onClose: () => void
  onSaid: (device: DeviceOut) => void
  opener?: () => HTMLElement | null
}) {
  const title = device.this_device ? 'Whose phone is this?' : `Whose phone is ${device.name}?`
  return (
    <Sheet open={open} title={title} onClose={onClose} opener={opener}>
      <Choices device={device} people={people} onClose={onClose} onSaid={onSaid} />
    </Sheet>
  )
}

function Choices({
  device,
  people,
  onClose,
  onSaid,
}: {
  device: DeviceOut
  people: PersonOut[]
  onClose: () => void
  onSaid: (device: DeviceOut) => void
}) {
  const marks = usePersonMarks()
  const [saying, setSaying] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const sending = useRef(false)

  async function say(person: string): Promise<void> {
    if (sending.current) return
    if (person === device.person) return onClose()
    sending.current = true
    setSaying(person)
    setProblem(null)
    try {
      const said = await api<DeviceOut>(`/v1/devices/${encodeURIComponent(device.id)}/person`, {
        method: 'PUT',
        body: JSON.stringify({ person }),
      })
      onSaid(said) // first, so closing is not taken for a "Not now"
      onClose()
    } catch (reason) {
      setProblem((reason as Error).message)
      setSaying(null)
    } finally {
      sending.current = false
    }
  }

  return (
    <div className="whose">
      {/* It opens by itself after a sign-in, so it never opens on a name: an Enter would pick it. */}
      <p tabIndex={-1} data-autofocus>
        {device.this_device ? 'This phone' : 'It'} can then change that person&apos;s papers and
        Home papers. Everyone&apos;s papers stay open to read.
      </p>
      <ul className="whose-people">
        {people.map((person) => {
          const mark = marks.get(person.id)
          return (
            <li key={person.id}>
              <button
                type="button"
                className="whose-person"
                aria-current={person.id === device.person ? 'true' : undefined}
                aria-disabled={saying !== null || undefined}
                onClick={() => void say(person.id)}
              >
                <span aria-hidden="true">
                  {mark !== undefined && <Face person={mark} size="header" />}
                </span>
                <span className="whose-name">{person.name}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {problem !== null && (
        <p className="region-error" role="alert">
          {problem}
        </p>
      )}
      <button type="button" className="b s" onClick={onClose}>
        {device.person == null ? 'Not now' : 'Leave it as it is'}
      </button>
    </div>
  )
}
