/** Types for scripts/public-view.mjs, so tests can import the public reader. */

export function publicSupabaseConfig(): { url: string; key: string };
export function hasPublicConfig(): boolean;
export function readPublicView(
  view: string,
  options?: { timeoutMs?: number },
): Promise<Record<string, unknown>[]>;
export function callPublicRpc(
  name: string,
  options?: { arguments?: Record<string, unknown>; timeoutMs?: number },
): Promise<unknown>;
export function writeGithubOutputs(values: Record<string, string | number>): Promise<void>;
