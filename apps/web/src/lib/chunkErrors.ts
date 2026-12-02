/**
 * Pages load their code on demand. After a new deployment (or a dropped connection) an old tab can
 * ask for a file that is gone: reloading once fetches the current build.
 */
const KEY = 'certichain-chunk-reload';
const QUIET_MS = 60_000;

export const isChunkError = (error: unknown) =>
  error instanceof Error &&
  /dynamically imported module|Importing a module script failed|Unable to preload|not a valid JavaScript MIME type/i.test(
    error.message,
  );

/** True if a reload was started. At most one per minute, so a broken deployment cannot loop. */
export function reloadOnce(reload = () => window.location.reload()) {
  try {
    const last = Number(sessionStorage.getItem(KEY));
    if (last && Date.now() - last < QUIET_MS) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    return false; // without storage a loop could not be detected
  }
  reload();
  return true;
}
