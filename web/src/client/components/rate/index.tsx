/**
 * A rate as its 2 parts, `001` and `KB/s`: the digits hold still, and the
 * unit sits at the right of a box as wide as the widest unit (bar.css).
 */
import { component } from 'visage-dom'

import { rateParts } from '../../utils/format/index.ts'

export const Rate = component<{ bytesPerSecond: number }>(function* Rate(props) {
  yield () => {
    const { digits, unit } = rateParts(props.bytesPerSecond)
    return (
      <span class="rate-figure">
        <span class="rate-digits">{digits}</span> <span class="rate-unit">{unit}</span>
      </span>
    )
  }
})
