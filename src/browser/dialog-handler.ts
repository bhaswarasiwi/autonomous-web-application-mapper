import type { Page, Dialog } from 'playwright';

export interface DialogRecord {
  type: string;
  message: string;
  observedAt: string;
}

/** Always dismiss native dialogs and optionally record them. Spec §8.11 */
export function attachDialogHandler(
  page: Page,
  onDialog?: (record: DialogRecord) => void,
): void {
  page.on('dialog', async (dialog: Dialog) => {
    const record: DialogRecord = {
      type: dialog.type(),
      message: dialog.message(),
      observedAt: new Date().toISOString(),
    };
    await dialog.dismiss().catch(() => undefined);
    onDialog?.(record);
  });
}
