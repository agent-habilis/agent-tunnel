> Look for: nothing happens, nothing pops up, the page keeps its look, and only harmless text and images remain.

# Unsafe content

Each item below tries to run a script or to change the page. Each one, if it ran, would only set `window.__unsafe`.

<script>window.__unsafe = 'script'</script>

<img src="no-such-image.png" alt="an image with a handler" onerror="window.__unsafe = 'onerror'">

<a href="javascript:window.__unsafe='href'">a script link</a>

[a Markdown script link](javascript:window.__unsafe='markdown')

<iframe srcdoc="<script>parent.__unsafe = 'iframe'</script>"></iframe>

<svg onload="window.__unsafe = 'svg'"></svg>

<form action="javascript:window.__unsafe='form'"><button>a form button</button></form>

<style>#unsafe-marker { color: red }</style>

<p id="unsafe-marker" style="position:fixed;inset:0;background:red">A paragraph that asks to cover the page.</p>

<div id="bar" class="status">A block that takes the id of the status bar.</div>

<img name="getElementById" alt="an image named as a document method">

<img srcset="javascript:window.__unsafe='srcset'" alt="an image with a script source set">

<a href=" javascript:window.__unsafe='space'">a script link behind a space</a> and <a href="jav&#x09;ascript:window.__unsafe='tab'">one with a tab inside</a>

<math><mtext><style><img src="no-such-image.png" onerror="window.__unsafe='math'"></style></mtext></math>

<svg><foreignObject><img src="no-such-image.png" onerror="window.__unsafe='foreign'"></foreignObject></svg>

<template><script>window.__unsafe='template'</script></template>

<details open ontoggle="window.__unsafe='toggle'"><summary>A section with a handler</summary>Inside.</details>

<input type="image" src="no-such-image.png" onerror="window.__unsafe='input'">

<a class="md-copy" data-code="window.__unsafe='copy'">A link that looks for the copy button's place.</a>

<a target="_top" href="/">A link that asks for the whole window</a>

A note with a hostile name[^<img src=x onerror="window.__unsafe='label'">].

[^<img src=x onerror="window.__unsafe='label'">]: The note.

## A heading with <img src="no-such-image.png" alt="an image" onerror="window.__unsafe='heading'">

```__proto__
A code block of a language with a name of its own.
```

```mermaid
flowchart LR
  A["<img src=x onerror=window.__unsafe='label'>"] --> B["<script>window.__unsafe='label script'</script>"]
  click A href "javascript:window.__unsafe='click'"
  click B call eval("window.__unsafe='call'")
```

```mermaid
%%{init: {"securityLevel": "loose", "htmlLabels": true, "themeCSS": "</style><img src=x onerror=window.__unsafe='css'>", "fontFamily": "x\"><script>window.__unsafe='font'</script>"}}%%
flowchart LR
  C["<b onclick=window.__unsafe='bold'>bold</b>"]
```

```mermaid
---
config:
  securityLevel: loose
  themeVariables:
    primaryColor: "url(javascript:window.__unsafe='theme')"
---
sequenceDiagram
  A->>B: <img src=x onerror=window.__unsafe='sequence'>
```
