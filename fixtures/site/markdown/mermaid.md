> Look for: diagrams you can zoom and move, and a broken one that shows its source and the error.

# Diagrams

```mermaid
flowchart LR
  Harbour --> OldMill[Old Mill] --> Orchard[Orchard Road]
  OldMill --> Foundry
```

```mermaid
sequenceDiagram
  Rider->>Gate: tap card
  Gate-->>Rider: open
```

## Classes

```mermaid
classDiagram
  class Stop {
    +String name
    +arrive()
  }
  class Terminus
  Stop <|-- Terminus
```

## States

```mermaid
stateDiagram-v2
  [*] --> Waiting
  Waiting --> Boarding: bus arrives
  Boarding --> [*]
```

## Entities

```mermaid
erDiagram
  ROUTE ||--o{ STOP : serves
  STOP {
    string name
    int platform
  }
```

## Gantt

```mermaid
gantt
  title Works on the line
  dateFormat YYYY-MM-DD
  section Harbour
  Survey :done, a, 2027-01-04, 5d
  Rebuild :active, b, after a, 10d
  section Orchard
  Paint :c, after b, 4d
```

## Pie

```mermaid
pie title Riders by hour
  "Morning" : 45
  "Midday" : 20
  "Evening" : 35
```

## Git

```mermaid
gitGraph
  commit
  branch night-line
  commit
  checkout main
  commit
  merge night-line
```

## Mindmap

```mermaid
mindmap
  root((Network))
    Lines
      Red
      Blue
    Stops
      Harbour
      Foundry
```

## Timeline

```mermaid
timeline
  title The line so far
  2024 : Survey
  2025 : First stop
  2026 : Night service
```

## Journey

```mermaid
journey
  title A ride
  section Before
    Walk to stop: 4: Rider
    Wait: 2: Rider
  section Ride
    Sit down: 5: Rider
```

## Quadrant

```mermaid
quadrantChart
  title Stops
  x-axis Quiet --> Busy
  y-axis Plain --> Loved
  Harbour: [0.8, 0.7]
  Foundry: [0.3, 0.4]
```

## Requirement

```mermaid
requirementDiagram
  requirement shelter {
    id: 1
    text: every stop has one
    risk: low
    verifymethod: inspection
  }
  element bench {
    type: furniture
  }
  bench - satisfies -> shelter
```

## C4

```mermaid
C4Context
  title Around the ticket gate
  Person(rider, "Rider")
  System(gate, "Gate")
  Rel(rider, gate, "taps")
```

## Sankey

```mermaid
sankey-beta
Harbour,Centre,40
Foundry,Centre,25
Centre,Orchard,50
```

## XY chart

```mermaid
xychart-beta
  title "Riders"
  x-axis [Mon, Tue, Wed, Thu]
  y-axis "riders" 0 --> 500
  bar [320, 410, 380, 460]
```

## Block

```mermaid
block-beta
  columns 3
  Ticket Gate Platform
```

## Packet

```mermaid
packet-beta
  0-15: "Route"
  16-31: "Stop"
```

## Kanban

```mermaid
kanban
  Todo
    [Paint the shelter]
  Done
    [Fix the clock]
```

## Architecture

```mermaid
architecture-beta
  group depot(cloud)[Depot]
  service board(server)[Board] in depot
  service times(database)[Times] in depot
  board:R -- L:times
```

## A big one, to zoom

```mermaid
flowchart LR
  Stop1[Stop 1] --> Stop2[Stop 2]
  Stop2[Stop 2] --> Stop3[Stop 3]
  Stop3[Stop 3] --> Stop4[Stop 4]
  Stop4[Stop 4] --> Stop5[Stop 5]
  Stop4 --> Depot1[Depot 1]
  Stop5[Stop 5] --> Stop6[Stop 6]
  Stop6[Stop 6] --> Stop7[Stop 7]
  Stop7[Stop 7] --> Stop8[Stop 8]
  Stop8[Stop 8] --> Stop9[Stop 9]
  Stop8 --> Depot2[Depot 2]
  Stop9[Stop 9] --> Stop10[Stop 10]
  Stop10[Stop 10] --> Stop11[Stop 11]
  Stop11[Stop 11] --> Stop12[Stop 12]
  Stop12[Stop 12] --> Stop13[Stop 13]
  Stop12 --> Depot3[Depot 3]
  Stop13[Stop 13] --> Stop14[Stop 14]
  Stop14[Stop 14] --> Stop15[Stop 15]
  Stop15[Stop 15] --> Stop16[Stop 16]
  Stop16[Stop 16] --> Stop17[Stop 17]
  Stop16 --> Depot4[Depot 4]
  Stop17[Stop 17] --> Stop18[Stop 18]
  Stop18[Stop 18] --> Stop19[Stop 19]
  Stop19[Stop 19] --> Stop20[Stop 20]
  Stop20[Stop 20] --> Stop21[Stop 21]
  Stop20 --> Depot5[Depot 5]
  Stop21[Stop 21] --> Stop22[Stop 22]
  Stop22[Stop 22] --> Stop23[Stop 23]
  Stop23[Stop 23] --> Stop24[Stop 24]
  Stop24[Stop 24] --> Stop25[Stop 25]
  Stop24 --> Depot6[Depot 6]
  Stop25[Stop 25] --> Stop26[Stop 26]
  Stop26[Stop 26] --> Stop27[Stop 27]
  Stop27[Stop 27] --> Stop28[Stop 28]
```

## Closed

<details>
<summary>A diagram in a closed section</summary>

```mermaid
flowchart TB
  Shed --> Yard --> Road
```

</details>

A broken one:

```mermaid
flowchart LR
  A -->
```
