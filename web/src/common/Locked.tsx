// Why this phone may not change a paper, where its controls would be. The Mac sends the sentence
// with the paper and refuses the change as well, so this is only so nobody taps in vain. A phone
// that has not said whose it is can say so from here.
import { Icon } from '../app/icons.tsx'
import { askWhosePhone, usePhoneUnsaid } from '../app/useSession.ts'

export function Locked({ why }: { why: string }) {
  const unsaid = usePhoneUnsaid()
  return (
    <div className="locked-note">
      <p>
        <Icon name="lock" />
        <span>{unsaid ? 'To change papers, first say whose phone this is.' : why}</span>
      </p>
      {unsaid && (
        <button type="button" className="b s" onClick={askWhosePhone}>
          Say whose phone this is
        </button>
      )}
    </div>
  )
}
