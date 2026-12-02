import { cn } from '@/lib/utils';

/** The official MetaMask fox (MetaMask's own SVG, stored locally). Use only for MetaMask actions. */
export function MetaMaskIcon({ className }: { className?: string }) {
  return (
    <img
      src="/brand/wallets/metamask-fox.svg"
      alt=""
      aria-hidden
      draggable={false}
      className={cn('size-5 shrink-0 object-contain', className)}
    />
  );
}
