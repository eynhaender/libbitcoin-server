import { priceTitle } from '@/components/fiat';
import { usePrice, usePricedCoin } from '@/lib/hooks/usePrice';
import { CURRENCIES, PRICE_SOURCES, formatPrice, setPriceCurrency, usePriceCurrency } from '@/lib/prices';

const TITLE = `Prices are requested by this browser from ${PRICE_SOURCES.map((source) => source.name).join(', ')}, not by the node. Each of them sees your network address.`;

export function PriceSelect() {
  const coin = usePricedCoin();
  const currency = usePriceCurrency();
  const price = usePrice();
  if (!coin) return null;
  return (
    <>
      {price && (
        <span className="text-textPrimary text-sm tabular-nums" title={priceTitle(price)}>
          {formatPrice(price)}
        </span>
      )}
      <select
        aria-label="Prices"
        title={TITLE}
        value={currency ?? ''}
        onChange={(event) => {
          setPriceCurrency(event.target.value);
        }}
        className="border-accent/40 bg-surface text-textPrimary focus:border-accent focus:ring-accent rounded-md border py-1.5 pr-8 pl-3 text-sm"
      >
        <option value="">No prices</option>
        {CURRENCIES.map((item) => (
          <option key={item} value={item}>
            {item}
          </option>
        ))}
      </select>
    </>
  );
}
