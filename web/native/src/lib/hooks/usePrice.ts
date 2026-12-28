import { useQuery } from '@tanstack/react-query';
import { useServerConfiguration } from '@/lib/hooks/useBlockchainData';
import { PRICE_REFRESH_MS, pricedCoin, requestPrice, usePriceCurrency, type Price, type PricedCoin } from '@/lib/prices';

/** The coin of the node that prices apply to, null on a test network. */
export function usePricedCoin(): PricedCoin | null {
  const { data: configuration } = useServerConfiguration();
  return configuration ? pricedCoin(configuration.coin, configuration.network) : null;
}

/** The price of the node's coin in the chosen currency, null while there is none. */
export function usePrice(): Price | null {
  const coin = usePricedCoin();
  const currency = usePriceCurrency();
  const { data } = useQuery({
    queryKey: ['price', coin, currency],
    queryFn: () => (coin && currency ? requestPrice(coin, currency) : null),
    enabled: coin !== null && currency !== null,
    staleTime: PRICE_REFRESH_MS,
    refetchInterval: PRICE_REFRESH_MS,
    retry: false,
  });
  return coin && currency ? (data ?? null) : null;
}
