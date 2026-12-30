// one fixed model per provider; the settings panel and the server both read this
export const PROVIDERS = {
  openrouter: {
    label: "OpenRouter",
    keyHint: "sk-or-...",
    model: "google/gemini-3.5-flash-lite",
  },
  google: {
    label: "Google AI Studio",
    keyHint: "AIza...",
    model: "gemini-3.5-flash-lite",
  },
  anthropic: {
    label: "Anthropic",
    keyHint: "sk-ant-...",
    model: "claude-haiku-5-5",
  },
  openai: {
    label: "OpenAI",
    keyHint: "sk-...",
    model: "gpt-6.1-terra",
  },
} as const;

export type UserProvider = keyof typeof PROVIDERS;

export const PROVIDER_IDS = Object.keys(PROVIDERS) as UserProvider[];
