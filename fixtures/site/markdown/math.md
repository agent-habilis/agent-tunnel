> Look for: typeset formulas. And prices that stay text, and a broken formula that stays as written.

# Maths

The fare is $f(z) = 2.40 + 0.70(z - 1)$ for $z$ zones.

$$
\bar{t} = \frac{1}{n} \sum_{i=1}^{n} t_i
$$

```math
v = \frac{d}{t}
```

Code form: $`\sqrt{a^2 + b^2}`$. A day costs $5 and a week $10: no maths there.

Broken: $\frac{1}{$ stays as written.

## A matrix

$$
A = \begin{pmatrix} 1 & 2 & 3 \\ 4 & 5 & 6 \\ 7 & 8 & 9 \end{pmatrix}
$$

## Aligned equations

$$
\begin{aligned}
s &= v t + \frac{1}{2} a t^2 \\
  &= \frac{v + u}{2} t
\end{aligned}
$$

## Cases

$$
\text{fare}(z) = \begin{cases} 2.40 & \text{if } z = 1 \\ 2.40 + 0.70(z - 1) & \text{if } z > 1 \end{cases}
$$

## Wider than a phone

It scrolls inside its own box, and the page does not get wider.

$$
T = t_{\text{Harbour}} + t_{\text{Old Mill}} + t_{\text{Orchard Road}} + t_{\text{Foundry}} + t_{\text{Museum}} + t_{\text{Lakeside}} + t_{\text{Airport}} + t_{\text{Depot}}
$$

## In a table, a list and a heading like $e^{i\pi} + 1 = 0$

| Line    | Headway            |
| ------- | ------------------ |
| Harbour | $h = \frac{60}{8}$ |
| Orchard | $h = \frac{60}{5}$ |

- The first stop: $t_0 = 0$
- Every next one: $t_n = t_{n-1} + d_n$

## Dollars, colours and links

An escaped \$x\$ stays text, and a dollar in a formula is $\$2.40$.

Colour: $\color{#0a84ff}{x} + \textcolor{orange}{y}$.

A link in a formula does nothing: $\href{https://example.com}{\text{no link}}$.

## A command of the formula's own

$$
\newcommand{\norm}[1]{\left\lVert#1\right\rVert} \norm{x} \le \norm{y} + \norm{z} \implies \norm{x}^2 \le \dots \iff a \ne b \cdots
$$

## A block that never closes

The `$$` below has no closing one: it stays text, and takes nothing with it.

$$
This line is text too.
