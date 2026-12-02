/** Per-DApp-origin grants for the libProven connector. One grant per origin, scoped to a folder, revocable. */
import type { Grant, ScopeRequest } from "./protocol.js";

export const GRANTS_KEY = "provenconnect:grants:v1";

export interface GrantStore {
  get(origin: string): Grant | null;
  put(grant: Grant): void;
  revoke(origin: string): void;
  list(): Grant[];
}

type KV = Pick<Storage, "getItem" | "setItem">;

export function grantStore(kv: KV = localStorage, key = GRANTS_KEY): GrantStore {
  const read = (): Record<string, Grant> => {
    try {
      const parsed = JSON.parse(kv.getItem(key) || "{}") as Record<string, Grant>;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  };
  const write = (all: Record<string, Grant>) => kv.setItem(key, JSON.stringify(all));
  return {
    get: (origin) => read()[origin] ?? null,
    put: (grant) => write({ ...read(), [grant.origin]: grant }),
    revoke: (origin) => {
      const all = read();
      delete all[origin];
      write(all);
    },
    list: () => Object.values(read()).sort((a, b) => b.grantedAt - a.grantedAt),
  };
}

/** True when an existing grant already covers everything a DApp asks for (so no consent screen is needed). */
export function grantCovers(grant: Grant | null, request: ScopeRequest): boolean {
  if (!grant) return false;
  if (grant.folder !== request.folder) return false;
  if (request.access === "readwrite" && grant.access !== "readwrite") return false;
  if (request.profile && !grant.profile) return false;
  if (request.orgs && !grant.orgs) return false;
  if (request.sign && !grant.sign) return false;
  return true;
}
