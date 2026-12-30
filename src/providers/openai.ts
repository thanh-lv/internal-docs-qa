import OpenAI from 'openai';
import type { ChatMessage, ChatResult, LlmProvider, ToolDefinition, Usage } from './types.js';

/** Works with OpenAI and any OpenAI-compatible endpoint (set OPENAI_BASE_URL). */
export class OpenAiProvider implements LlmProvider {
  readonly name = 'openai';
  private client: OpenAI;

  constructor(
    apiKey: string,
    baseURL: string,
    readonly chatModel: string,
    readonly embeddingModel: string,
    private readonly dimensions: number,
  ) {
    this.client = new OpenAI({ apiKey, baseURL, maxRetries: 2, timeout: 30_000 });
  }

  async embed(texts: string[]): Promise<{ vectors: number[][]; usage: Usage }> {
    const res = await this.client.embeddings.create({
      model: this.embeddingModel,
      input: texts,
      dimensions: this.dimensions,
    });
    return {
      vectors: res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding),
      usage: { promptTokens: res.usage?.prompt_tokens ?? 0, completionTokens: 0 },
    };
  }

  async chat(messages: ChatMessage[], tools: ToolDefinition[], signal?: AbortSignal): Promise<ChatResult> {
    const res = await this.client.chat.completions.create(
      {
        model: this.chatModel,
        temperature: 0.1,
        messages: messages.map(toOpenAi),
        tools: tools.length
          ? tools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.parameters } }))
          : undefined,
      },
      { signal },
    );
    const msg = res.choices[0]?.message;
    return {
      content: msg?.content ?? null,
      toolCalls: (msg?.tool_calls ?? [])
        .filter((c) => c.type === 'function')
        .map((c) => ({ id: c.id, name: c.function.name, arguments: c.function.arguments })),
      usage: { promptTokens: res.usage?.prompt_tokens ?? 0, completionTokens: res.usage?.completion_tokens ?? 0 },
    };
  }
}

function toOpenAi(m: ChatMessage): OpenAI.Chat.Completions.ChatCompletionMessageParam {
  switch (m.role) {
    case 'tool':
      return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
    case 'assistant':
      return {
        role: 'assistant',
        content: m.content,
        tool_calls: m.toolCalls?.map((c) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: c.arguments } })),
      };
    default:
      return { role: m.role, content: m.content };
  }
}
