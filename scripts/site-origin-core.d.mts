/** Types for scripts/site-origin-core.mjs, so tests can import the comparison. */

/** One layer's value, or why it has none. */
export interface OriginLayer {
  origin: string | null;
  problem: string | null;
}

/** Where each layer keeps its value, in the order the messages name them. */
export declare const ORIGIN_LAYERS: readonly {
  layer: "app" | "scripts" | "database";
  where: string;
}[];

export declare function originOf(value: unknown): string | null;

export declare function singleOriginIn(text: unknown): OriginLayer;

export declare function compareSiteOrigins(
  layers?: Partial<Record<"app" | "scripts" | "database", Partial<OriginLayer>>>,
): { ok: boolean; problems: string[]; line: string };
