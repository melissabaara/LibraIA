"use client";

import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export type DialogField = { name: string; label: string; type?: "text" | "date" | "datetime-local" | "number" | "textarea" | "select"; required?: boolean; options?: { value: string; label: string }[]; min?: number };

/**
 * A small create form in a dialog, driven by a list of fields. Used for projects
 * and tasks; reuse it for any "name + a few fields" creation instead of writing
 * a new dialog each time.
 */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  fields,
  submitLabel,
  onSubmit,
  extra,
  initialValues,
  submitDisabled = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  fields: DialogField[];
  submitLabel: string;
  /** Returns an error message to show, or null on success (the dialog then closes). */
  onSubmit: (values: Record<string, string>) => Promise<string | null>;
  /** Anything that is not a plain text field (e.g. a `DocumentField`), rendered above the buttons. */
  extra?: ReactNode;
  /** Starting values (edit mode). Read once: change the component `key`, or mount it only while open, to reset. */
  initialValues?: Record<string, string>;
  /** Blocks the submit button (e.g. while a file is still uploading). */
  submitDisabled?: boolean;
}) {
  const [values, setValues] = useState<Record<string, string>>(initialValues ?? {});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    const message = await onSubmit(values);
    setPending(false);
    if (message) return setError(message);
    setValues(initialValues ?? {});
    setError(null);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>

          {error && (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          {fields.map((field) => {
            const id = `field-${field.name}`;
            const common = { id, required: field.required, value: values[field.name] ?? "" };
            const set = (value: string) => setValues((previous) => ({ ...previous, [field.name]: value }));
            return (
              <div key={field.name} className="flex flex-col gap-1.5">
                <label htmlFor={id} className="text-sm font-medium">
                  {field.label}
                </label>
                {field.type === "textarea" ? (
                  <textarea
                    {...common}
                    rows={3}
                    onChange={(event) => set(event.target.value)}
                    className="rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  />
                ) : field.type === "select" ? (
                  <select
                    {...common}
                    onChange={(event) => set(event.target.value)}
                    className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <option value="">Choose…</option>
                    {field.options?.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input {...common} type={field.type ?? "text"} min={field.min} onChange={(event) => set(event.target.value)} />
                )}
              </div>
            );
          })}
          {extra}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || submitDisabled}>
              {pending ? "Saving…" : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
