import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ThemeProvider } from '@/features/theme/theme';
import { createQueryClient } from '@/lib/queryClient';
import { listenForSessionChanges } from '@/lib/sessionSync';
import { createRouter } from './router';
import './styles/globals.css';

const queryClient = createQueryClient();
const router = createRouter();
listenForSessionChanges(queryClient);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <RouterProvider router={router} />
          <Toaster position="bottom-right" />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
