/** The worker of 1 file: the source in; out, the parsed HTML, or that it is too heavy to draw. */
import { PARSER_VERSION, type Answer } from '../../utils/markdown/parse-apart/index.ts'
import { parse } from '../../utils/markdown/parse/index.ts'
import { expandsTooFar, tooHeavy } from '../../utils/markdown/too-heavy/index.ts'

function answer(source: string): Answer {
  if (expandsTooFar(source)) return { version: PARSER_VERSION, heavy: true }
  const parsed = parse(source)
  // Never the HTML of a heavy file: to copy it to the page costs too.
  return tooHeavy(parsed.html) ? { version: PARSER_VERSION, heavy: true } : { version: PARSER_VERSION, ...parsed }
}

self.onmessage = ({ data }: MessageEvent<string>) => self.postMessage(answer(data))
