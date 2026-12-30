/**
 * @module web/ui/lib/download
 *
 * DOM helper for triggering browser file downloads from Blobs.
 */

/** Triggers a browser file download from a Blob, deferring URL revocation for Safari/iOS compatibility. */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
