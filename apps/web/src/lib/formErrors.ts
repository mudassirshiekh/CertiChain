import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { isApiError } from './api';

/**
 * Maps API validation errors onto form fields. `pathMap` translates API paths
 * (e.g. "admin.password") to form field names. Returns true if any field was set.
 */
export function applyApiErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  pathMap: Record<string, Path<T>> = {},
): boolean {
  if (!isApiError(error)) return false;
  let applied = false;
  for (const issue of error.fieldIssues) {
    const field = pathMap[issue.path] ?? (issue.path as Path<T>);
    if (!field) continue;
    setError(field, { type: 'server', message: issue.message });
    applied = true;
  }
  return applied;
}

/** True when an error should be shown as a general form message (not per field). */
export const isGeneralError = (error: unknown) =>
  !(isApiError(error) && error.fieldIssues.length > 0);
