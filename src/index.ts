/**
 * Opt-in **live cursors** for ws-asyncapi.
 *
 * This package adds *no protocol* — it's a thin, smoothed projection over the
 * general presence machinery. It consumes only two existing seams:
 *   • the client's `presence` surface (`subscribe` + `self`), and
 *   • `query-core`'s `Subscribable` contract,
 * so the core libs and framework bindings stay free of any cursor opinion. Send
 * positions with the general volatile `client.presence.update({ cursor })`, and
 * render the result of {@link cursorsStore} via the binding's generic store hook
 * (`useStore` in `@ws-asyncapi/react`, `fromStore` in `@ws-asyncapi/solid`).
 *
 * ```ts
 * import { cursorsStore } from "@ws-asyncapi/cursors";
 * import { useStore } from "@ws-asyncapi/react";
 *
 * const cursors = useStore(useMemo(() => cursorsStore(ws.client), []));
 * // cursors: Map<socketId, { x, y }> — others only, smoothed
 * ```
 */
import type { Subscribable } from "@ws-asyncapi/query-core";

/** A 2D cursor point. */
export interface CursorPoint {
    x: number;
    y: number;
}

/**
 * Pluggable receiver-side smoothing. The interface is exactly what
 * `perfect-cursors` implements (`new PerfectCursor(onChange)` has
 * `addPoint`/`dispose`), so it's a drop-in **without being a dependency** — pass
 * `(cb) => new PerfectCursor(cb)`, the built-in {@link lerpSmoother}, or omit it.
 */
export interface CursorSmoother {
    addPoint(point: [number, number]): void;
    dispose(): void;
}
export type SmootherFactory = (
    onChange: (point: [number, number]) => void,
) => CursorSmoother;

/**
 * Zero-dependency smoother: lerps toward each new point over the measured
 * inter-sample interval via `requestAnimationFrame` (60fps from a slower wire
 * rate). Degrades to passthrough (immediate, last-write) when there's no
 * `requestAnimationFrame` (SSR / tests).
 */
export const lerpSmoother: SmootherFactory = (onChange) => {
    const raf =
        typeof requestAnimationFrame !== "undefined"
            ? requestAnimationFrame
            : null;
    if (!raf) return { addPoint: (p) => onChange(p), dispose: () => {} };
    const now = () =>
        typeof performance !== "undefined" ? performance.now() : Date.now();

    let from: [number, number] | null = null;
    let to: [number, number] | null = null;
    let cur: [number, number] | null = null;
    let start = 0;
    let dur = 80;
    let last = 0;
    let frame = 0;

    const tick = () => {
        frame = 0;
        if (!from || !to) return;
        const t = dur > 0 ? Math.min(1, (now() - start) / dur) : 1;
        cur = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
        onChange(cur);
        if (t < 1) frame = raf(tick);
    };

    return {
        addPoint(p) {
            const n = now();
            dur = last ? Math.min(n - last, 300) : 80;
            last = n;
            from = cur ?? p;
            to = p;
            start = n;
            if (!frame) frame = raf(tick);
        },
        dispose() {
            if (frame && typeof cancelAnimationFrame !== "undefined")
                cancelAnimationFrame(frame);
            frame = 0;
        },
    };
};

/** The slice of a ws-asyncapi client {@link cursorsStore} needs (structurally
 *  satisfied by `WsClient`); generic over the channel's presence state `S`. */
export interface CursorsClient<S> {
    presence: {
        readonly self: string | null;
        subscribe(cb: (members: Map<string, S>) => void): () => void;
    };
}

/** Options for {@link cursorsStore}. */
export interface CursorsOptions<S> {
    /** extract the cursor point from a member's presence state (default: `.cursor`) */
    field?: (state: S) => CursorPoint | null | undefined;
    /** receiver smoothing: a {@link SmootherFactory}, or `false` for raw last-write
     *  (default: {@link lerpSmoother}) */
    smoothing?: false | SmootherFactory;
}

/**
 * Live cursors as a {@link Subscribable}: a `Map<socketId, {x,y}>` of *other*
 * members' (optionally smoothed) cursor positions, derived from presence diffs.
 * Self is excluded; members that leave (or clear their cursor) are dropped. Bind
 * it with the framework's generic store hook (`useStore` / `fromStore`).
 */
export function cursorsStore<S = { cursor?: CursorPoint | null }>(
    client: CursorsClient<S>,
    options?: CursorsOptions<S>,
): Subscribable<Map<string, CursorPoint>> {
    const getField =
        options?.field ??
        ((s: S) => (s as { cursor?: CursorPoint } | null)?.cursor);
    const factory =
        options?.smoothing === false
            ? null
            : (options?.smoothing ?? lerpSmoother);

    const out = new Map<string, CursorPoint>();
    let snapshot = new Map<string, CursorPoint>();
    const listeners = new Set<() => void>();
    const smoothers = new Map<string, CursorSmoother>();
    let presenceUnsub: (() => void) | null = null;

    const notify = () => {
        snapshot = new Map(out);
        for (const l of listeners) l();
    };
    const setPoint = (id: string, p: CursorPoint) => {
        out.set(id, p);
        notify();
    };

    const onRoster = (members: Map<string, S>) => {
        const self = client.presence.self;
        const seen = new Set<string>();
        for (const [id, state] of members) {
            if (id === self) continue;
            const pt = getField(state);
            if (!pt) continue;
            seen.add(id);
            if (!factory) {
                setPoint(id, { x: pt.x, y: pt.y });
                continue;
            }
            let sm = smoothers.get(id);
            if (!sm) {
                sm = factory((p) => setPoint(id, { x: p[0], y: p[1] }));
                smoothers.set(id, sm);
            }
            sm.addPoint([pt.x, pt.y]);
        }
        // drop members who left or cleared their cursor
        for (const id of [...out.keys()]) {
            if (!seen.has(id)) {
                smoothers.get(id)?.dispose();
                smoothers.delete(id);
                out.delete(id);
                notify();
            }
        }
    };

    return {
        subscribe(onChange) {
            listeners.add(onChange);
            if (!presenceUnsub)
                presenceUnsub = client.presence.subscribe(onRoster);
            return () => {
                listeners.delete(onChange);
                if (listeners.size === 0) {
                    presenceUnsub?.();
                    presenceUnsub = null;
                    for (const s of smoothers.values()) s.dispose();
                    smoothers.clear();
                    out.clear();
                }
            };
        },
        getSnapshot: () => snapshot,
    };
}
