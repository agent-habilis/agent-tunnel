/** The worker of 1 file: the source in, the parsed HTML out. */
import { parse } from '../../utils/markdown/parse/index.ts'

self.onmessage = ({ data }: MessageEvent<string>) => self.postMessage(parse(data))
