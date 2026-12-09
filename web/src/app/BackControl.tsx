// The Back button at the left end of the toolbar on a phone, on every view except Home: an arrow
// and the word. It goes back in the app's own history. With none (a shortcut opened straight on a
// document, say) it goes to the parent, which is Home for a document, a person, an area and the
// rest: a phone has no sidebar to find the way from.
import { Icon } from './icons.tsx'
import { canGoBack, navigate } from './location.ts'
import { type Route, hrefFor } from './route.ts'

export function BackControl({ route }: { route: Route }) {
  if (route.name === 'home') return null
  return (
    <button
      type="button"
      className="back-control"
      onClick={() => {
        if (canGoBack()) window.history.back()
        else navigate(hrefFor({ name: 'home' }))
      }}
    >
      <Icon name="back" />
      <span>Back</span>
    </button>
  )
}
