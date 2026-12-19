/**
 * The 2 folder pickers, and the file picker. Call each one synchronously from a click handler: an
 * `await` before the picker spends the user activation, and Safari then
 * refuses the picker. Both reject with an `AbortError` on cancel.
 */
import type { DirectoryHandle } from './sources.ts'

type DirectoryPicker = (options: { mode: 'read' }) => Promise<DirectoryHandle>

/** The live picker exists only in Chromium: home.html hides its button elsewhere. */
export function pickLiveFolder(): Promise<DirectoryHandle> {
  return (window as unknown as { showDirectoryPicker: DirectoryPicker }).showDirectoryPicker({ mode: 'read' })
}

/** `<input webkitdirectory>`: every desktop browser has it. */
export function pickFolderFiles(): Promise<File[]> {
  return pickWith({ multiple: true, webkitdirectory: true })
}

/** `<input type="file">`: 1 file, on every browser. */
export function pickFile(): Promise<File> {
  return pickWith({}).then((files) => {
    const file = files[0]
    if (!file) throw new DOMException('The user aborted a request.', 'AbortError')
    return file
  })
}

function pickWith(options: { multiple?: boolean; webkitdirectory?: boolean }): Promise<File[]> {
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = options.multiple ?? false
  input.webkitdirectory = options.webkitdirectory ?? false
  // Off-screen, not `display: none`: WebKit fires no `change` on a hidden input.
  input.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;width:1px;height:1px'
  document.body.append(input)
  const picked = new Promise<File[]>((resolve, reject) => {
    input.addEventListener('change', () => {
      input.remove()
      resolve([...(input.files ?? [])])
    })
    input.addEventListener('cancel', () => {
      input.remove()
      reject(new DOMException('The user aborted a request.', 'AbortError'))
    })
  })
  input.click()
  return picked
}
