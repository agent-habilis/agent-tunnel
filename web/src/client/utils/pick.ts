/**
 * The pickers: a folder or files, live where the browser can (Chromium's
 * File System Access API), else a snapshot. Call each one synchronously from a click handler: an
 * `await` before the picker spends the user activation, and Safari then
 * refuses the picker. Both reject with an `AbortError` on cancel.
 */
import type { DirectoryHandle, PickedFile } from './sources.ts'

type Pickers = {
  showDirectoryPicker?: (options: { mode: 'read' }) => Promise<DirectoryHandle>
  showOpenFilePicker?: (options: { multiple: true }) => Promise<PickedFile[]>
}

const pickers = () => window as unknown as Pickers

/** The folder: its live handle where the browser has one (Chromium), else its files. */
export function pickFolder(): Promise<DirectoryHandle | File[]> {
  const { showDirectoryPicker } = pickers()
  return showDirectoryPicker ? showDirectoryPicker({ mode: 'read' }) : pickFolderFiles()
}

/** The files, 1 or many: their live handles where the browser has them (Chromium), else the files. */
export function pickFiles(): Promise<PickedFile[]> {
  const { showOpenFilePicker } = pickers()
  return showOpenFilePicker ? showOpenFilePicker({ multiple: true }) : pickWith({ multiple: true }).then(orAbort)
}

/** `<input webkitdirectory>`: every desktop browser has it. */
function pickFolderFiles(): Promise<File[]> {
  return pickWith({ multiple: true, webkitdirectory: true })
}

/** A `change` with no file is a cancel. */
function orAbort(files: File[]): File[] {
  if (files.length === 0) throw new DOMException('The user aborted a request.', 'AbortError')
  return files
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
