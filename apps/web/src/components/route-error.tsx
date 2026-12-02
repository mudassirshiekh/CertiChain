import { useEffect } from 'react';
import { useRouteError } from 'react-router';
import { Button } from '@/components/ui/button';
import { isChunkError, reloadOnce } from '@/lib/chunkErrors';

/** Last resort for a page that could not be loaded or crashed while rendering. */
export function RouteError() {
  const error = useRouteError();
  const missingCode = isChunkError(error);
  useEffect(() => {
    if (missingCode) reloadOnce();
  }, [missingCode]);
  return (
    <div
      role="alert"
      className="flex min-h-dvh flex-col items-center justify-center px-6 text-center"
    >
      <h1 className="text-base font-semibold">
        {missingCode ? 'This page couldn’t be loaded' : 'Something went wrong on this page'}
      </h1>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">
        {missingCode
          ? 'CertiChain may have been updated, or the connection dropped. Reload to continue.'
          : 'Reload the page. If it happens again, try later.'}
      </p>
      <div className="mt-6 flex gap-2">
        <Button onClick={() => window.location.reload()}>Reload</Button>
        <Button asChild variant="outline">
          <a href="/">Go to the home page</a>
        </Button>
      </div>
    </div>
  );
}
