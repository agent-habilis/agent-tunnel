#!/usr/bin/env bun
/**
 * Make the media of the sample site in `fixtures/site/`: an audio page, a
 * video page, a gallery with 1 detail page per image, and `files/`, a folder
 * with no `index.html` that the providers list. Everything comes
 * from ffmpeg's own test sources, so it has no license and no download.
 *
 * The output is checked in: only a change of this script needs ffmpeg.
 */
import { mkdirSync } from 'node:fs'
import path from 'node:path'

import { fail, ROOT, run } from './tools.ts'

const SITE = path.join(ROOT, 'fixtures', 'site')

if (!Bun.which('ffmpeg')) fail(['error: ffmpeg is not installed. On macOS: brew install ffmpeg'])

const ffmpeg = (...args: string[]) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args])

// --- audio: 30 s of a slow arpeggio, long enough that a seek needs a range ---
mkdirSync(path.join(SITE, 'audio'), { recursive: true })
const notes = [220, 277.18, 329.63, 440, 329.63, 277.18]
const melody = notes.map((hz, i) => `between(mod(t,3),${i * 0.5},${i * 0.5 + 0.5})*sin(2*PI*${hz}*t)`).join('+')
ffmpeg(
  '-f',
  'lavfi',
  '-i',
  `aevalsrc=exprs='0.4*(${melody})*exp(-2*mod(t,0.5))':s=44100:d=30`,
  '-c:a',
  'libmp3lame',
  '-b:a',
  '96k',
  path.join(SITE, 'audio', 'arpeggio.mp3'),
)
await page(
  'audio/index.html',
  'Audio',
  `
    <p>30 s of MP3. Drag the playhead: each seek is a byte range request over the tunnel.</p>
    <audio id="audio" controls preload="metadata" src="arpeggio.mp3"></audio>`,
)

// --- video: 12 s of H.264 with a tone, the index at the front ---
mkdirSync(path.join(SITE, 'video'), { recursive: true })
ffmpeg(
  '-f',
  'lavfi',
  '-i',
  'testsrc2=size=640x360:rate=30:duration=12',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=330:duration=12',
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-profile:v',
  'main',
  '-crf',
  '30',
  '-c:a',
  'aac',
  '-b:a',
  '64k',
  '-movflags',
  '+faststart',
  '-shortest',
  path.join(SITE, 'video', 'test-pattern.mp4'),
)
await page(
  'video/index.html',
  'Video',
  `
    <p>12 s of H.264. The browser fetches it in byte ranges.</p>
    <video id="video" controls preload="metadata" width="640" height="360" src="test-pattern.mp4"></video>`,
)

// --- gallery: 6 images, a list page, and 1 detail page each ---
const images: { name: string; title: string; source: string; seek?: string }[] = [
  { name: 'mandelbrot', title: 'Mandelbrot', source: 'mandelbrot=size=800x500:end_scale=0.3' },
  // Frame 0 of `life` is random noise: take 1 from after the pattern settles.
  {
    name: 'life',
    title: 'Game of life',
    source: 'life=size=200x125:mold=10:ratio=0.2:life_color=#d65a31:death_color=#1b1f27,scale=800:500:flags=neighbor',
    seek: '6',
  },
  { name: 'cellular', title: 'Cellular automaton', source: 'cellauto=size=800x500:rule=110' },
  { name: 'bars', title: 'Colour bars', source: 'smptehdbars=size=800x500' },
  { name: 'pattern', title: 'Test pattern', source: 'testsrc2=size=800x500' },
  { name: 'gradient', title: 'Gradient', source: 'gradients=size=800x500:c0=#d65a31:c1=#3fb950:c2=#1f6feb:n=3:seed=7' },
]
mkdirSync(path.join(SITE, 'gallery'), { recursive: true })
for (const image of images) {
  ffmpeg(
    '-f',
    'lavfi',
    '-i',
    image.source,
    '-ss',
    image.seek ?? '0',
    '-frames:v',
    '1',
    '-q:v',
    '4',
    path.join(SITE, 'gallery', `${image.name}.jpg`),
  )
}
await page(
  'gallery/index.html',
  'Gallery',
  `
    <p>${images.length} images. Each one opens its own page, with its own URL.</p>
    <ul class="grid">
${images.map((image) => `      <li><a href="${image.name}.html"><img src="${image.name}.jpg" alt="${image.title}" width="240" height="150" /><span>${image.title}</span></a></li>`).join('\n')}
    </ul>`,
)
for (const [i, image] of images.entries()) {
  const previous = images[(i + images.length - 1) % images.length]!
  const next = images[(i + 1) % images.length]!
  await page(
    `gallery/${image.name}.html`,
    image.title,
    `
    <p><a href="./">← Gallery</a> · ${i + 1} of ${images.length}</p>
    <img id="photo" src="${image.name}.jpg" alt="${image.title}" width="800" height="500" />
    <p><a rel="prev" href="${previous.name}.html">← ${previous.title}</a> · <a rel="next" href="${next.name}.html">${next.title} →</a></p>`,
  )
}

// --- files: no index.html, so each folder shows its listing ---
const FILES = path.join(SITE, 'files')
const text = (file: string, content: string) => Bun.write(path.join(FILES, file), content)
await text('readme.txt', 'A folder with no index.html: the provider lists it, like Apache.\n')
await text('data.json', `${JSON.stringify({ name: 'agent-tunnel', files: 9, listing: true }, null, 2)}\n`)
await text('table.csv', 'name,size\nreadme.txt,65\ndata.json,62\n')
await text('name with spaces.txt', 'A name with spaces: its link is percent-encoded.\n')
await text('café.txt', 'A name with a non-ASCII letter.\n')
await text('sample.pdf', samplePdf('A sample PDF from agent-tunnel.'))
await text('docs/guide.md', '# Guide\n\nA file in a subfolder.\n')
await text('docs/notes.txt', 'Another file in a subfolder.\n')
await text('docs/deep/leaf.txt', 'A file 2 folders down.\n')
await text('empty/.keep', '')
ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x200', '-frames:v', '1', '-q:v', '4', path.join(FILES, 'photo.jpg'))

async function page(file: string, title: string, body: string): Promise<void> {
  const depth = file.split('/').length - 1
  const up = '../'.repeat(depth)
  await Bun.write(
    path.join(SITE, file),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${title} · agent-tunnel fixture</title>
    <link rel="stylesheet" href="${up}css/site.css" />
  </head>
  <body>
    <p><a href="${up}">Home</a></p>
    <h1>${title}</h1>${body}
  </body>
</html>
`,
  )
}

console.log(`made the media of ${SITE}`)

/**
 * A 1-page PDF that says `line`: the smallest valid file, with the offsets of
 * its cross-reference table counted here, so it needs no PDF tool.
 */
function samplePdf(line: string): string {
  const stream = `BT /F1 24 Tf 72 720 Td (${line}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return pdf
}
