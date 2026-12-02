import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SearchInput } from './controls';

describe('search box', () => {
  it('applies typed text once when focus leaves, so a late timer cannot cancel a row click', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onChange = vi.fn();
    render(
      <TooltipProvider>
        <SearchInput value="" onChange={onChange} />
      </TooltipProvider>,
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'ada');
    await user.tab(); // leaving the box applies it immediately
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('ada');
    vi.advanceTimersByTime(1000); // the debounce must not send it a second time
    expect(onChange).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
