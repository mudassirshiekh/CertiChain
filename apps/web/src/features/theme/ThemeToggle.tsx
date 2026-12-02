import { Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTheme } from './useTheme';

/** Sun / moon switch. Exposes its state to assistive technology as a pressed toggle. */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggle } = useTheme();
  const dark = theme === 'dark';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      onClick={toggle}
      className={cn(
        'relative inline-flex h-8 w-[3.75rem] shrink-0 items-center rounded-full border bg-muted p-0.5 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'absolute top-0.5 left-0.5 size-6 rounded-full bg-primary shadow transition-transform duration-200',
          dark && 'translate-x-[1.75rem]',
        )}
      />
      <Sun
        className={cn(
          'relative z-10 ml-1.5 size-3.5 transition-colors',
          dark ? 'text-muted-foreground' : 'text-primary-foreground',
        )}
        aria-hidden
      />
      <Moon
        className={cn(
          'relative z-10 mr-1.5 ml-auto size-3.5 transition-colors',
          dark ? 'text-primary-foreground' : 'text-muted-foreground',
        )}
        aria-hidden
      />
    </button>
  );
}
