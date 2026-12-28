import { expect, test } from 'bun:test'

import { install } from './index.ts'

/** The shim's own stack: Bun has one of its own, so install into an empty scope. */
function shim(): typeof DisposableStack {
  const scope: { Symbol: object; DisposableStack?: unknown } = { Symbol: {} }
  install(scope)
  return scope.DisposableStack as typeof DisposableStack
}

test('a scope without them gets the symbols that the lowering of `using` falls back to', () => {
  const scope: { Symbol: { dispose?: symbol; asyncDispose?: symbol }; DisposableStack?: unknown } = { Symbol: {} }
  install(scope)
  expect(scope.Symbol.dispose).toBe(Symbol.for('Symbol.dispose'))
  expect(scope.Symbol.asyncDispose).toBe(Symbol.for('Symbol.asyncDispose'))
  expect(scope.DisposableStack).toBeFunction()
})

test('what a scope has stays', () => {
  const dispose = Symbol('own')
  const scope = { Symbol: { dispose }, DisposableStack }
  install(scope)
  expect(scope.Symbol.dispose).toBe(dispose)
  expect(scope.DisposableStack).toBe(DisposableStack)
})

test('dispose runs everything once, last in first out', () => {
  const Stack = shim()
  const stack = new Stack()
  const seen: string[] = []
  stack.defer(() => seen.push('defer'))
  stack.adopt('adopt', (value) => seen.push(value))
  stack.use({ [Symbol.dispose]: () => seen.push('use') })
  stack.use(null)
  stack[Symbol.dispose]()
  stack.dispose()
  expect(seen).toEqual(['use', 'adopt', 'defer'])
  expect(stack.disposed).toBe(true)
  expect(() => stack.defer(() => {})).toThrow(ReferenceError)
})

test('move hands the work to a new stack', () => {
  const Stack = shim()
  const stack = new Stack()
  let runs = 0
  stack.defer(() => runs++)
  const next = stack.move()
  stack.dispose()
  expect(runs).toBe(0)
  next.dispose()
  expect(runs).toBe(1)
})

test('an error does not stop the rest, and a second one chains the first', () => {
  const Stack = shim()
  const stack = new Stack()
  let ran = false
  stack.defer(() => {
    throw new Error('second')
  })
  stack.defer(() => (ran = true))
  stack.defer(() => {
    throw new Error('first')
  })
  expect(() => stack.dispose()).toThrow(expect.objectContaining({ name: 'SuppressedError' }))
  expect(ran).toBe(true)
})

test('a value with no dispose method is refused', () => {
  const Stack = shim()
  expect(() => new Stack().use({} as Disposable)).toThrow(TypeError)
})
