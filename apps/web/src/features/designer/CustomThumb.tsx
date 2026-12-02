import { PAGE_SIZE, designSchema, sampleValuesFor } from '@certichain/shared';
import { useEffect, useRef, useState } from 'react';
import { DesignView } from './DesignView';

/** Miniature of a saved custom design for the template list (sample data, labelled by the card). */
export function CustomThumb({ design }: { design: unknown }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(280);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const parsed = designSchema.safeParse(design);
  if (!parsed.success) {
    return <div className="aspect-[1.414] rounded-lg border bg-muted/40" aria-hidden />;
  }
  const d = parsed.data;
  const page = PAGE_SIZE[d.orientation];
  return (
    <div
      ref={ref}
      className="relative flex aspect-[1.414] items-center justify-center overflow-hidden rounded-lg border bg-muted/30"
      aria-hidden
    >
      <DesignView
        design={d}
        zoom={Math.min(width / page.w, width / 1.414 / page.h)}
        ctx={{
          mode: 'sample',
          values: sampleValuesFor(d),
          logoUrl: null,
          assetUrl: (id) => `/api/templates/assets/${id}`,
        }}
      />
    </div>
  );
}
