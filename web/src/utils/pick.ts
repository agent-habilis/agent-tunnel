/**
 * The 2 folder pickers. Call each one synchronously from a click handler: an
 * `await` before the picker spends the user activation, and Safari then
 * refuses the picker. Both reject with an `AbortError` on cancel.
 */
import type { DirectoryHandle } from './sources.ts'

type DirectoryPicker = (options: { mode: 'read' }) => Promise<DirectoryHandle>

/** The live picker exists only in Chromium. */
export function canPickLive(): boolean {
  // On the server, which renders the pages: as in Chromium, the browser most have.
  if (typeof window === 'undefined') return true
  return typeof (window as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
}

export function pickLiveFolder(): Promise<DirectoryHandle> {
  return (window as unknown as { showDirectoryPicker: DirectoryPicker }).showDirectoryPicker({ mode: 'read' })
}

/**
 * `<input webkitdirectory>`: every desktop browser has it. `onClosed` runs
 * when the dialog closes on a pick, before the files come: Safari takes a
 * while over a big folder (a large video), and the page says so meanwhile.
 * The window gets its focus back as the dialog closes.
 */
export function pickFolderFiles(onClosed: () => void = () => {}): Promise<File[]> {
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.webkitdirectory = true
  // Off-screen, not `display: none`: WebKit fires no `change` on a hidden input.
  input.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;width:1px;height:1px'
  document.body.append(input)
  let settled = false
  const closed = () => setTimeout(() => settled || onClosed(), 0)
  const picked = new Promise<File[]>((resolve, reject) => {
    input.addEventListener('change', () => {
      settled = true
      window.removeEventListener('focus', closed)
      input.remove()
      resolve([...(input.files ?? [])])
    })
    input.addEventListener('cancel', () => {
      settled = true
      window.removeEventListener('focus', closed)
      input.remove()
      reject(new DOMException('The user aborted a request.', 'AbortError'))
    })
  })
  input.click()
  window.addEventListener('focus', closed, { once: true })
  return picked
}
