import { cn } from '@/lib/utils';

/**
 * The approved CertiChain logo, extracted from the brand identity sheet (public/brand). The dark-mode
 * asset has a white wordmark and the light-mode asset a navy one; CSS picks the right one, so there is
 * no flash and no JavaScript involved. `withWordmark={false}` shows the icon-only mark.
 */
export function Logo({
  className,
  withWordmark = true,
}: {
  className?: string;
  withWordmark?: boolean;
}) {
  const sizes = withWordmark ? 'h-8 w-auto' : 'size-8';
  return (
    <span className={cn('inline-flex shrink-0 items-center', className)}>
      <img
        src={withWordmark ? '/brand/logo-light.png' : '/brand/logo-icon-light.png'}
        alt="CertiChain"
        className={cn(sizes, 'object-contain dark:hidden')}
        draggable={false}
      />
      <img
        src={withWordmark ? '/brand/logo-dark.png' : '/brand/logo-icon.png'}
        alt=""
        aria-hidden
        className={cn(sizes, 'hidden object-contain dark:block')}
        draggable={false}
      />
    </span>
  );
}
