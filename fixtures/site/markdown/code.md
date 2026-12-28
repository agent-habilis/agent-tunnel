> Look for: colours in each block, a copy button, and long lines that scroll by themselves.

# Code

Inline `code` sits in the text.

```ts
interface Stop {
  name: string
  platform?: number
}
export const next = (stops: Stop[]): Stop | undefined => stops.at(0)
```

```rust
fn main() {
    let stops = ["Harbour", "Old Mill"];
    println!("{}", stops.join(" -> "));
}
```

```python
def fare(zones: int) -> float:
    return 2.40 + 0.70 * max(zones - 1, 0)
```

```go
func Fare(zones int) float64 { return 2.40 + 0.70*float64(zones-1) }
```

```bash
for stop in harbour mill orchard; do echo "$stop"; done
```

```json
{ "line": 7, "stops": ["Harbour", "Old Mill"], "open": true }
```

```yaml
line: 7
stops:
  - Harbour
```

```html
<p class="stop">Harbour</p>
```

```css
.stop {
  margin: 0;
  color: rebeccapurple;
}
```

```sql
SELECT name FROM stops WHERE line = 7 ORDER BY position;
```

```diff
- departs 06:10
+ departs 06:15
```

```text
No language, no colours. This one line is long enough that it has to scroll sideways on any screen, so that the page itself never does: Harbour, Old Mill, Orchard Road, Foundry Lane, Weir Bridge.
```

```geojson
{
  "type": "Point",
  "coordinates": [
    0,
    0
  ]
}
```
