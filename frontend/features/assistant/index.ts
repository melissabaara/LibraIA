/** CLIENT entry of the assistant module. The SERVER entry is `./server`. */
export type {
  AssistantConfig,
  AssistantSuggestion,
  AssistantValidationsConfig,
  ValidationAction,
  ValidationDescriptor,
  ValidationField,
} from "./config";
export { AssistantProvider } from "./ui/assistant-provider";
export { AssistantChat } from "./ui/assistant-chat";
