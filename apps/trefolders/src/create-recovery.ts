import { isTransientSponsorError } from "@trefolders/sponsored-client";

/** First new numeric dataset id that appeared after a create was attempted. */
export function newDatasetId(beforeIds: Iterable<string>, datasets: { id: string }[]): string | undefined {
  const before = new Set(beforeIds);
  return datasets.find((dataset) => !before.has(dataset.id) && /^\d+$/.test(dataset.id))?.id;
}

export interface CreateWithAdoptionOptions {
  listIds: () => Promise<string[]>;
  create: () => Promise<{ dataSetId: string }>;
  sleep?: (ms: number) => Promise<void>;
  /** How long to poll for an already-created dataset after a dropped response, before retrying create. */
  adoptWaitMs?: number;
  /** Extra create attempts after the first (each only if adoption did not find a new dataset). */
  maxCreates?: number;
}

/**
 * Create a dataset, but if the client loses the response (Failed to fetch / net change) after the
 * sponsor already landed it, pick up that dataset instead of posting create again immediately.
 */
export async function createWithAdoption(opts: CreateWithAdoptionOptions): Promise<{ dataSetId: string; adopted: boolean }> {
  const before = new Set(await opts.listIds().catch(() => []));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const adoptWaitMs = opts.adoptWaitMs ?? 20_000;
  const maxCreates = opts.maxCreates ?? 2;

  const adopt = async (): Promise<string | undefined> => {
    const ids = await opts.listIds().catch(() => [] as string[]);
    return newDatasetId(before, ids.map((id) => ({ id })));
  };

  let lastError: unknown;
  for (let n = 0; n < maxCreates; n++) {
    try {
      const made = await opts.create();
      return { dataSetId: made.dataSetId, adopted: false };
    } catch (error) {
      lastError = error;
      if (!isTransientSponsorError(error)) throw error;
      const idNow = await adopt();
      if (idNow) return { dataSetId: idNow, adopted: true };
      const start = Date.now();
      let delay = 500;
      while (Date.now() - start < adoptWaitMs) {
        await sleep(delay);
        const id = await adopt();
        if (id) return { dataSetId: id, adopted: true };
        delay = Math.min(delay * 2, 4_000);
      }
    }
  }
  const id = await adopt();
  if (id) return { dataSetId: id, adopted: true };
  throw lastError;
}
