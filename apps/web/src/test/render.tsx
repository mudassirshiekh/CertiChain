import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ThemeProvider } from '@/features/theme/theme';
import { createQueryClient, STARTUP_KEYS } from '@/lib/queryClient';
import { routes as appRoutes } from '@/router';

/**
 * Renders with the real providers. Pass `element` for a single page, or omit it to mount
 * the full application route table at `path`.
 */
export function renderApp(path: string, element?: ReactNode, routePath = path) {
  const client = createQueryClient();
  client.setDefaultOptions({
    queries: { retry: false, staleTime: 0 },
    mutations: { retry: false },
  });
  for (const key of STARTUP_KEYS) {
    client.setQueryDefaults(key, { ...client.getQueryDefaults(key), retry: false });
  }
  const routes: RouteObject[] = element
    ? [
        { path: routePath, element },
        { path: '*', element: <p>Navigated away</p> },
      ]
    : appRoutes;
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  const utils = render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <RouterProvider router={router} />
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { ...utils, user, router, client };
}
