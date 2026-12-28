/**
 * `DisposableStack` and `Symbol.dispose` for a browser without them: Safari
 * before 27.3. visage-router builds a `DisposableStack` when it mounts, so
 * without this the home page stops at its first render. Import it for its
 * effect, from the module that uses the router.
 *
 * In the built bundle it does not run first: the router's chunk is a static
 * import of the home page's entry, so that chunk is evaluated before this. It
 * works because the symbols are `Symbol.for('Symbol.dispose')` and its async
 * twin, the same keys that Bun's lowering of `using` falls back to, and the
 * only `new DisposableStack` runs when the Router mounts. That holds only while
 * no module builds a stack, or reads `Symbol.dispose` unguarded, at import time.
 */

/** `DisposableStack` of the standard, for the synchronous side only. */
class Stack {
  #stack: (() => void)[] = []
  #disposed = false

  get disposed(): boolean {
    return this.#disposed
  }

  use<T>(value: T): T {
    this.#open()
    if (value === null || value === undefined) return value
    const dispose: unknown = (value as Partial<Disposable>)[Symbol.dispose]
    if (typeof dispose !== 'function') throw new TypeError('the value is not disposable')
    this.#add(() => dispose.call(value))
    return value
  }

  adopt<T>(value: T, onDispose: (value: T) => void): T {
    this.#open()
    if (typeof onDispose !== 'function') throw new TypeError('onDispose is not a function')
    this.#add(() => onDispose(value))
    return value
  }

  defer(onDispose: () => void): void {
    this.#open()
    if (typeof onDispose !== 'function') throw new TypeError('onDispose is not a function')
    this.#add(() => onDispose())
  }

  move(): Stack {
    this.#open()
    const next = new Stack()
    next.#stack = this.#stack
    this.#stack = []
    this.#disposed = true
    return next
  }

  /** Last in, first out. Each one runs: the errors are chained, the newest outside. */
  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    let failed: { error: unknown } | undefined
    for (const dispose of this.#stack.splice(0).reverse()) {
      try {
        dispose()
      } catch (error) {
        failed = { error: failed ? suppressed(error, failed.error) : error }
      }
    }
    if (failed) throw failed.error
  }

  #open(): void {
    if (this.#disposed) throw new ReferenceError('the stack is disposed')
  }

  #add(dispose: () => void): void {
    this.#stack.push(dispose)
  }
}

/** A `SuppressedError`, also where there is none. */
function suppressed(error: unknown, earlier: unknown): Error {
  const message = 'an error was suppressed during disposal'
  if (typeof SuppressedError === 'function') return new SuppressedError(error, earlier, message)
  return Object.assign(new Error(message), { name: 'SuppressedError', error, suppressed: earlier })
}

/** Add what `scope` lacks. What it has stays. */
export function install(scope: { Symbol: object; DisposableStack?: unknown }): void {
  for (const name of ['dispose', 'asyncDispose']) {
    if (!(name in scope.Symbol)) Object.defineProperty(scope.Symbol, name, { value: Symbol.for(`Symbol.${name}`) })
  }
  if (!scope.DisposableStack) {
    Object.defineProperty(Stack.prototype, Symbol.dispose, { value: Stack.prototype.dispose, writable: true, configurable: true })
    scope.DisposableStack = Stack
  }
}

install(globalThis)
