import { useEffect, useRef } from 'react';
import type { RiverLayout } from '@/lib/utils/coin-river';
import { CoinRiverScene } from '@/lib/utils/coin-river-scene';
import { useTheme } from '@/lib/theme';
import { ViewFrame } from '@/components/view-frame';
import { readPalette } from '@/components/template-scene-view';

interface CoinRiverViewProps {
  layout: RiverLayout;
  // The hash of a tx of the layout.
  hash: (tx: number) => string;
  // The label of a tx under the pointer.
  describe: (tx: number) => string;
  // The pending txs that confirm in the outcome shown, or null for all.
  lit: ReadonlySet<number> | null;
  selected: number;
  // The tx clicked, or -1 for a click on free space.
  onSelect: (tx: number) => void;
}

export function CoinRiverView({ layout, hash, describe, lit, selected, onSelect }: CoinRiverViewProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<CoinRiverScene | null>(null);
  const select = useRef(onSelect);
  const label = useRef(describe);
  const theme = useTheme();

  useEffect(() => {
    select.current = onSelect;
    label.current = describe;
  }, [onSelect, describe]);

  useEffect(() => {
    if (!canvas.current) return;
    const animate = !globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const created = new CoinRiverScene(
      canvas.current,
      (tx) => {
        select.current(tx);
      },
      (tx) => label.current(tx),
      animate
    );
    scene.current = created;
    return () => {
      created.destroy();
      scene.current = null;
    };
  }, []);

  useEffect(() => {
    scene.current?.setLayout(layout, hash);
  }, [layout, hash]);

  useEffect(() => {
    scene.current?.setPalette(readPalette());
  }, [theme]);

  useEffect(() => {
    scene.current?.setLit(lit);
  }, [lit]);

  useEffect(() => {
    scene.current?.setSelected(selected);
  }, [selected]);

  return (
    <ViewFrame
      onPan={(dx, dy) => {
        scene.current?.panBy(-dx, -dy);
      }}
      onReset={() => {
        scene.current?.resetView();
        onSelect(-1);
      }}
      hint="Drag to orbit · shift- or right-drag to pan · scroll to zoom · click a tx"
      touchHint="Drag to orbit · two fingers to pan, pinch to zoom, twist to turn · tap a tx"
    >
      <canvas
        ref={canvas}
        tabIndex={0}
        aria-label="The account's coins in 3D: block height runs up, each coin a tube from the tx that made it to the tx that spends it, as wide as its value. Unspent coins reach the plane of the top, and the txs of the pool lie above it. Drag to orbit, scroll to zoom, click a tx to select it."
        className="bg-surface focus-visible:outline-textPrimary block h-[min(620px,70vh)] min-h-80 w-full cursor-grab touch-none rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 active:cursor-grabbing"
      />
    </ViewFrame>
  );
}
