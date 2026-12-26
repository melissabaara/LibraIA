/**
 * Compatibility re-export: `ConfirmDialog` now lives in `components/ui` so the
 * reusable assistant module (`features/assistant`) may import it without
 * breaking its import boundary (see `eslint.config.mjs`).
 */
export { ConfirmDialog, type ConfirmDialogProps } from "@/components/ui/confirm-dialog";
