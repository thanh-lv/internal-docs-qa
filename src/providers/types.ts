/** Token usage reported by the model provider, used for cost tracking. */
export interface Usage {
  promptTokens: number;
  completionTokens: number;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON Schema
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string; // raw JSON from the model, validated before use
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface ChatResult {
  content: string | null;
  toolCalls: ToolCall[];
  usage: Usage;
}

/**
 * Everything the app needs from an LLM vendor. Keeping it this small makes the
 * vendor swappable (OpenAI, any OpenAI-compatible API, or the offline mock).
 */
export interface LlmProvider {
  readonly name: string;
  readonly chatModel: string;
  readonly embeddingModel: string;
  embed(texts: string[]): Promise<{ vectors: number[][]; usage: Usage }>;
  chat(messages: ChatMessage[], tools: ToolDefinition[], signal?: AbortSignal): Promise<ChatResult>;
}
