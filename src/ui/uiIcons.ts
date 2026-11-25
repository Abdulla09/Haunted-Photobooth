/** Small line icons for the record preview and the camera screen (24 x 24 viewBox, stroked with currentColor). */
function icon(body: string): string {
  return (
    '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    body +
    '</svg>'
  );
}

export const SHARE_ICON = icon('<path d="M12 15V3M7.5 7.5 12 3l4.5 4.5"/><path d="M8 10H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-2"/>');
export const DOWNLOAD_ICON = icon('<path d="M12 3v12M7.5 10.5 12 15l4.5-4.5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>');
export const DISCARD_ICON = icon('<path d="M4 7h16M10 3h4M6 7l1 13a1.5 1.5 0 0 0 1.5 1.4h7a1.5 1.5 0 0 0 1.5-1.4L18 7M10 11v6M14 11v6"/>');
export const OPEN_ICON = icon('<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>');
export const RETRY_ICON = icon('<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/>');
export const HELP_ICON = icon('<path d="M9.2 9.2a2.9 2.9 0 0 1 5.6 1c0 2-2.8 2.6-2.8 4.3"/><path d="M12 18.4h.01" stroke-width="2.6"/>');
export const CLOSE_ICON = icon('<path d="M6 6l12 12M18 6 6 18"/>');
export const MASK_FACE_ICON = icon('<path d="M5 9c0-3.3 3-6 7-6s7 2.7 7 6v3c0 4.5-3.2 9-7 9s-7-4.5-7-9z"/><path d="M8.5 11h2.2M13.3 11h2.2M10 16.5c1.3.8 2.7.8 4 0"/>');
export const RECORD_ICON = icon('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/>');
export const LOCK_ICON = icon('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><path d="M12 14.5v2.5"/>');
export const CAMERA_OFF_ICON = icon(
  '<path d="M3 3l18 18"/><path d="M9.5 5H15l1.5 2H19a2 2 0 0 1 2 2v8.5M17 19H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h2"/>' +
    '<path d="M9.9 10.4A3 3 0 0 0 14 14.4"/>',
);
