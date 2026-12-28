import { useEffect, useState } from 'react';
import { fetchNativeWorkHeader } from '@/lib/native-contract';
import { errorText } from '@/lib/error-text';
import {
  NETWORK_RANGES,
  networkHashrate,
  windowHeights,
  type NetworkRange,
  type NetworkSample,
  type WorkHeader,
} from '@/lib/mining/network-hashrate';

const READERS = 16;

// Headers this deep are kept: a reorganization is not expected to reach them.
const SETTLED = 6;

// The headers read, by height, per native endpoint.
const cache = new Map<string, Map<number, WorkHeader>>();

export interface NetworkHashrate {
  samples: NetworkSample[] | null;
  read: number;
  total: number;
  error: string | null;
}

// The network hashrate of a range up to the confirmed top, read from the
// headers that bound its windows.
export function useNetworkHashrate(endpoint: string, top: number | undefined, range: NetworkRange): NetworkHashrate {
  const [state, setState] = useState<NetworkHashrate & { range: NetworkRange }>({
    samples: null,
    read: 0,
    total: 0,
    error: null,
    range,
  });

  useEffect(() => {
    if (top === undefined) return;
    const controller = new AbortController();
    const { blocks, window } = NETWORK_RANGES.find((entry) => entry.id === range) ?? NETWORK_RANGES[0];
    const heights = windowHeights(top, blocks, window);
    const known = cache.get(endpoint) ?? new Map<number, WorkHeader>();
    cache.set(endpoint, known);
    const read = new Map<number, WorkHeader>();
    const missing = heights.filter((height) => !known.has(height));
    let next = 0;
    // A new top keeps the samples shown until those up to it are read.
    setState((current) => ({
      samples: current.range === range ? current.samples : null,
      read: heights.length - missing.length,
      total: heights.length,
      error: null,
      range,
    }));

    const reader = async () => {
      while (next < missing.length) {
        const height = missing[next++];
        const { timestamp, bits } = await fetchNativeWorkHeader(endpoint, height, controller.signal);
        const header = { height, timestamp, bits };
        read.set(height, header);
        if (height <= top - SETTLED) known.set(height, header);
        setState((current) => ({ ...current, read: current.read + 1 }));
      }
    };

    Promise.all(Array.from({ length: Math.min(READERS, missing.length) }, reader))
      .then(() => {
        const headers = heights.map((height) => known.get(height) ?? read.get(height)).filter((header) => !!header);
        setState({ samples: networkHashrate(headers), read: heights.length, total: heights.length, error: null, range });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState((current) => ({ ...current, error: errorText(error) }));
      });

    return () => {
      controller.abort();
    };
  }, [endpoint, top, range]);

  return state;
}
