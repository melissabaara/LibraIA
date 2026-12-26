/**
 * Branding in ONE place: rename the product here (and in the backend
 * `PRODUCT_NAME` / agent-service `PRODUCT_NAME`) to make it yours.
 */
export const PRODUCT = {
  name: process.env.NEXT_PUBLIC_PRODUCT_NAME ?? "LibraIA",
  assistantName: process.env.NEXT_PUBLIC_ASSISTANT_NAME ?? "Libra",
  description: "Your personal library, with an AI assistant that knows the shelves.",
} as const;
