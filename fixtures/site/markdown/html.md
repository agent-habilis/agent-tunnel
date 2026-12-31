> Look for: keys, sub and sup, inserted text, a picture that takes its dark source, sized and aligned images, and no trace of the comment.

# HTML in Markdown

Press <kbd>Ctrl</kbd> + <kbd>K</kbd>. Water is H<sub>2</sub>O, an area is in m<sup>2</sup>, and this is <ins>inserted</ins>.

First line<br>second line.

<!-- You should not see this comment. -->

<p align="center">A centred paragraph.</p>

<div align="right">Text at the right.</div>

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../gallery/bars.jpg">
  <img src="../gallery/gradient.jpg" alt="Colour bars in dark mode, a gradient in light mode" width="240">
</picture>
<img src="../gallery/pattern.jpg" alt="A pattern, 120 by 80" width="120" height="80">
</p>

<img src="../gallery/gradient.jpg" alt="A gradient at the right" width="140" align="right">

Text flows beside an image aligned to the right, for as long as there is text to fill the space next to it, and then carries on underneath.

![Shown in dark mode only](../gallery/bars.jpg#gh-dark-mode-only)
![Shown in light mode only](../gallery/pattern.jpg#gh-light-mode-only)
