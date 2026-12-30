function applyRelayVisibilityChange(
  current: Record<string, number[]>,
  gatePhone: string,
  relay: number,
  visible: boolean,
): Record<string, number[]> {
  const nextMap: Record<string, number[]> = { ...current };
  const set = new Set(nextMap[gatePhone] || []);
  if (visible) set.delete(relay);
  else set.add(relay);
  if (set.size) nextMap[gatePhone] = [...set].sort((a, b) => a - b);
  else delete nextMap[gatePhone];
  return nextMap;
}

export interface RelayVisibilityQueue {
  seed: (map: Record<string, number[]>) => void;
  toggle: (gatePhone: string, relay: number, visible: boolean) => Promise<void>;
}

/**
 * Serializes `hiddenRelays` mutations against the latest in-memory map and rolls back to the last
 * committed server map only when the failing write is still the latest mutation.
 */
export function createRelayVisibilityQueue(
  persist: (nextMap: Record<string, number[]>) => Promise<void>,
  callbacks: {
    onOptimistic: (nextMap: Record<string, number[]>) => void;
    onSaved: () => void;
    onRollback: (committedMap: Record<string, number[]>, err: unknown) => void;
  },
): RelayVisibilityQueue {
  let committedMap: Record<string, number[]> = {};
  let latestMap: Record<string, number[]> = {};
  let latestSeq = 0;
  let chain: Promise<void> = Promise.resolve();
  return {
    seed(map: Record<string, number[]>) {
      if (latestSeq === 0) {
        committedMap = map;
        latestMap = map;
      }
    },
    toggle(gatePhone: string, relay: number, visible: boolean): Promise<void> {
      const nextMap = applyRelayVisibilityChange(latestMap, gatePhone, relay, visible);
      const seq = ++latestSeq;
      latestMap = nextMap;
      callbacks.onOptimistic(nextMap);
      const task = chain.then(async () => {
        try {
          await persist(nextMap);
          committedMap = nextMap;
          if (latestSeq === seq) callbacks.onSaved();
        } catch (err) {
          if (latestSeq === seq) {
            latestMap = committedMap;
            callbacks.onRollback(committedMap, err);
          }
        }
      });
      chain = task;
      return task;
    },
  };
}
