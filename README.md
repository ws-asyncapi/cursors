# @ws-asyncapi/cursors

Opt-in **live cursors** for [ws-asyncapi](https://github.com/ws-asyncapi). It adds
**no protocol and no opinion to the core libs** — it's a thin, smoothed
projection over the general presence machinery. Sending is the general volatile
primitive (`client.presence.update`); this package only turns the incoming
presence roster into a smoothed `Map<id, {x,y}>` you render.

## Why a separate package

The general libs (`@ws-asyncapi/client`, `query-core`, `react`, `solid`) stay
free of any cursor-shaped assumption. Cursors ride entirely on two existing
seams: the client's `presence` surface and `query-core`'s `Subscribable`
contract — bound to your framework with its generic store hook (`useStore` /
`fromStore`).

## Install

```bash
npm install @ws-asyncapi/cursors          # peer: @ws-asyncapi/query-core
# perfect-cursors is OPTIONAL (drop-in smoother), never required
```

## Server

Just put a cursor field in your presence schema — your names, your shape:

```ts
const board = new Channel("/board/:id", "board").presence(
  z.object({ name: z.string(), cursor: z.object({ x: z.number(), y: z.number() }).nullable() }),
);
```

## Send (general, volatile)

```ts
// throttle/coalesce to the latest with the client option (good cursor default)
const ws = createReactClient<typeof board>(url, "/board/1", { presenceThrottle: 50 });

await ws.client.presence.set({ name: "Alice", cursor: null }); // join once
onpointermove = (e) => ws.client.presence.update({ cursor: { x: e.clientX, y: e.clientY } });
```

## Receive (smoothed) — React

```ts
import { useMemo } from "react";
import { useStore } from "@ws-asyncapi/react";
import { cursorsStore } from "@ws-asyncapi/cursors";

const cursors = useStore(useMemo(() => cursorsStore(ws.client), []));
// cursors: Map<socketId, { x, y }> — others only, smoothed; render each
```

## Receive — Solid

```ts
import { fromStore } from "@ws-asyncapi/solid";
import { cursorsStore } from "@ws-asyncapi/cursors";

const cursors = fromStore(cursorsStore(ws.client)); // Accessor<Map<id,{x,y}>>
```

## Smoothing

Default is a **zero-dependency rAF lerp** (60fps render from a ~20Hz wire rate;
degrades to passthrough with no `requestAnimationFrame`). Swap it:

```ts
cursorsStore(ws.client, { smoothing: false });                    // raw last-write
import { PerfectCursor } from "perfect-cursors";                  // your install
cursorsStore(ws.client, { smoothing: (cb) => new PerfectCursor(cb) }); // best-in-class
```

`field` selects the cursor out of your presence state (default `.cursor`):

```ts
cursorsStore(ws.client, { field: (s) => s.pointer }); // type-checked against your schema
```

## How it updates

`presence.update` → volatile diff → fan-out → the receiver's `cursorsStore`
feeds each peer's point into its smoother → the smoother's rAF loop emits ~60fps
interpolated points → a new `Map` snapshot → `useStore`/`fromStore` re-renders.
Self is excluded; peers that leave (or null their cursor) are dropped and their
animation loop disposed.

## License

MIT
