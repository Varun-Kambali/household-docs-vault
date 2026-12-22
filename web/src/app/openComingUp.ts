// Listens for the service worker asking an open window to go to Coming up after a reminder tap,
// so the app routes there without reloading and keeps pages picked on Add.
import { APP_WINDOW, OPEN_COMING_UP } from '../swPolicy.ts'
import { navigate } from './location.ts'

export function listenForComingUp(
  container: Pick<ServiceWorkerContainer, 'addEventListener' | 'removeEventListener'> | undefined,
  go: (path: string) => void = navigate,
): () => void {
  if (
    container === undefined ||
    typeof container.addEventListener !== 'function' ||
    typeof container.removeEventListener !== 'function'
  ) {
    return () => undefined
  }
  const onMessage = (event: MessageEvent): void => {
    if ((event.data as { type?: unknown } | null)?.type !== OPEN_COMING_UP) return
    go('/coming-up')
    event.ports?.[0]?.postMessage({ ok: true })
  }
  container.addEventListener('message', onMessage)
  return () => container.removeEventListener('message', onMessage)
}

// The installed app says so to the service worker on every start, so a tapped reminder comes back
// to the app and not to a browser tab that is open on Arca too.
export async function tellWorkerThisIsTheApp(
  container: { ready: Promise<{ active: Pick<ServiceWorker, 'postMessage'> | null }> } | undefined,
  installed: boolean,
): Promise<void> {
  if (!installed || container === undefined) return
  const registration = await container.ready
  registration.active?.postMessage({ type: APP_WINDOW })
}
