import { describe, expect, it } from "bun:test";
import {
	type CursorSmoother,
	cursorsStore,
	lerpSmoother,
	type SmootherFactory,
} from "../src/index.ts";

function fakePresence(self: string | null = "me") {
	const cbs = new Set<(m: Map<string, unknown>) => void>();
	let unsubbed = 0;
	return {
		unsubbed: () => unsubbed,
		presence: {
			self,
			subscribe(cb: (m: Map<string, unknown>) => void) {
				cbs.add(cb);
				return () => {
					cbs.delete(cb);
					unsubbed++;
				};
			},
		},
		emit(m: Map<string, unknown>) {
			for (const cb of cbs) cb(m);
		},
	};
}

describe("cursorsStore (smoothing off)", () => {
	it("surfaces others' cursors and excludes self", () => {
		const p = fakePresence("me");
		const store = cursorsStore(p, { smoothing: false });
		store.subscribe(() => {});
		p.emit(
			new Map<string, unknown>([
				["me", { cursor: { x: 1, y: 1 } }],
				["a", { cursor: { x: 5, y: 6 } }],
			]),
		);
		const snap = store.getSnapshot();
		expect(snap.has("me")).toBe(false);
		expect(snap.get("a")).toEqual({ x: 5, y: 6 });
	});

	it("drops members who leave or clear their cursor", () => {
		const p = fakePresence("me");
		const store = cursorsStore(p, { smoothing: false });
		store.subscribe(() => {});
		p.emit(new Map<string, unknown>([["a", { cursor: { x: 5, y: 6 } }]]));
		expect(store.getSnapshot().has("a")).toBe(true);
		// a no longer present
		p.emit(new Map<string, unknown>([]));
		expect(store.getSnapshot().has("a")).toBe(false);
		// member present but no cursor field
		p.emit(new Map<string, unknown>([["b", { cursor: null }]]));
		expect(store.getSnapshot().has("b")).toBe(false);
	});

	it("honours a custom field extractor", () => {
		const p = fakePresence("me");
		const store = cursorsStore<{ pos?: { x: number; y: number } }>(p, {
			smoothing: false,
			field: (s) => s.pos,
		});
		store.subscribe(() => {});
		p.emit(new Map([["a", { pos: { x: 2, y: 3 } }]]));
		expect(store.getSnapshot().get("a")).toEqual({ x: 2, y: 3 });
	});
});

describe("cursorsStore (custom smoother)", () => {
	it("routes points through the smoother and disposes on leave + unsubscribe", () => {
		const disposed: string[] = [];
		const factory: SmootherFactory = (onChange) => {
			const sm: CursorSmoother = {
				addPoint: (pt) => onChange(pt), // immediate passthrough
				dispose: () => disposed.push("d"),
			};
			return sm;
		};
		const p = fakePresence("me");
		const store = cursorsStore(p, { smoothing: factory });
		const off = store.subscribe(() => {});
		p.emit(new Map<string, unknown>([["a", { cursor: { x: 9, y: 9 } }]]));
		expect(store.getSnapshot().get("a")).toEqual({ x: 9, y: 9 });

		p.emit(new Map<string, unknown>([])); // a leaves → smoother disposed
		expect(disposed).toHaveLength(1);

		off(); // last subscriber leaves → presence unsubscribed
		expect(p.unsubbed()).toBe(1);
	});
});

describe("lerpSmoother", () => {
	it("passes points straight through when requestAnimationFrame is absent", () => {
		const orig = globalThis.requestAnimationFrame;
		// @ts-expect-error simulate SSR / non-DOM
		globalThis.requestAnimationFrame = undefined;
		try {
			const points: Array<[number, number]> = [];
			const sm = lerpSmoother((p) => points.push(p));
			sm.addPoint([3, 4]);
			sm.addPoint([5, 6]);
			expect(points).toEqual([
				[3, 4],
				[5, 6],
			]);
			sm.dispose();
		} finally {
			globalThis.requestAnimationFrame = orig;
		}
	});
});
