> Look for: a closed section and an open one; text, code, a table and a diagram inside them.

# Collapsed sections

<details>
<summary>Closed until you press it</summary>

A paragraph with **bold** text and a [link](tables.md).

| Item  | Count |
| ----- | ----: |
| Lamps |    12 |

```js
console.log('inside a closed section')
```

```mermaid
flowchart LR
  Closed --> Opened --> Drawn
```

</details>

<details open>
<summary>Open from the start</summary>

<details>
<summary>And one inside it</summary>

The inner text.

</details>

</details>
