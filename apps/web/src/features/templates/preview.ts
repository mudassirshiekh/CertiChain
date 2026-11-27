import { toast } from 'sonner';
import { errorMessage } from '@/lib/api';
import { pdfObjectUrl } from '@/lib/download';

/** Opens an authenticated, watermarked template preview PDF in a new tab. */
export async function openTemplatePreview(templateId: string) {
  // Open synchronously (inside the click) so pop-up blockers allow it, then load the PDF into it
  const win = window.open('', '_blank');
  try {
    const url = await pdfObjectUrl(`/api/templates/${templateId}/preview`);
    if (win) win.location.href = url;
    else window.open(url, '_blank');
  } catch (err) {
    win?.close();
    toast.error(errorMessage(err, 'Could not load the preview'));
  }
}
