import { api } from './api';

/** Downloads an authenticated API file without exposing it via a public URL. */
export async function downloadFile(path: string, filename: string) {
  const blob = await api.blob(path);
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** Loads an authenticated PDF as an object URL (caller must revoke it). */
export async function pdfObjectUrl(path: string) {
  const blob = await api.blob(path);
  return URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
}
