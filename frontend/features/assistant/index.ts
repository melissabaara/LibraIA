/** CLIENT entry of the assistant module. The SERVER entry is `./server`. */
export type {
  AssistantConfig,
  AssistantSuggestion,
  AssistantToolRenderer,
  AssistantValidationsConfig,
  ToolRendererProps,
  ValidationAction,
  ValidationCustomEdit,
  ValidationDescriptor,
  ValidationEdit,
  ValidationEditProps,
  ValidationField,
  ValidationFieldEdit,
} from "./config";
export { AssistantProvider } from "./ui/assistant-provider";
export { AssistantChat } from "./ui/assistant-chat";
export { DocumentSummary } from "./ui/document-summary";
export { ToolRenderers } from "./ui/tool-renderers";
