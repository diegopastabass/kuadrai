/** Port hacia el modelo de lenguaje (ADR-0005: Genkit detrás de LlmPort). */
export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmPort {
  generate(input: { messages: LlmMessage[]; maxTokens?: number }): Promise<{ text: string; tokens: number }>;
}
