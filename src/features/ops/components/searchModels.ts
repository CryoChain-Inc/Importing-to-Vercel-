import type { AiProvider } from '../../../services/ops.service';

/**
 * The only models offered for price sync: ones that can search the web on their provider's API.
 * Hand-kept because no catalog says which models can search. The first model of each provider is its default.
 */
export interface SearchModel {
  id: string;
  name: string;
  note: string;
}
export interface ProviderInfo {
  id: AiProvider;
  name: string;
  /** Where ops creates an API key. */
  keyAt: string;
  how: string;
  models: SearchModel[];
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: 'gemini',
    name: 'Gemini',
    keyAt: 'aistudio.google.com/apikey',
    how: 'Google Search grounding',
    models: [
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', note: 'Fast, low cost' },
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', note: 'Most careful' },
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', note: 'Fast' },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    keyAt: 'platform.openai.com/api-keys',
    how: 'Built-in web search',
    models: [
      { id: 'gpt-4.1-mini', name: 'GPT-4.1 mini', note: 'Fast, low cost' },
      { id: 'gpt-4.1', name: 'GPT-4.1', note: 'More careful' },
      { id: 'gpt-5-mini', name: 'GPT-5 mini', note: 'Reasoning, low cost' },
    ],
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    keyAt: 'console.anthropic.com/settings/keys',
    how: 'Web search tool (enable it in the Console)',
    models: [
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', note: 'Balanced' },
      { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: 'Fast, low cost' },
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', note: 'Most careful' },
    ],
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    keyAt: 'perplexity.ai/settings/api',
    how: 'Searches on every answer and cites its pages',
    models: [
      { id: 'sonar', name: 'Sonar', note: 'Fast, low cost' },
      { id: 'sonar-pro', name: 'Sonar Pro', note: 'More sources per answer' },
      { id: 'sonar-reasoning-pro', name: 'Sonar Reasoning Pro', note: 'Most careful' },
    ],
  },
  {
    id: 'groq',
    name: 'Groq',
    keyAt: 'console.groq.com/keys',
    how: 'Compound searches by itself; gpt-oss uses browser search',
    models: [
      { id: 'groq/compound', name: 'Compound', note: 'Searches by itself' },
      { id: 'groq/compound-mini', name: 'Compound Mini', note: 'Faster, one search per answer' },
      { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B', note: 'Browser search tool' },
      { id: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B', note: 'Browser search tool' },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    keyAt: 'openrouter.ai/settings/keys',
    how: 'Web plugin. Needs account credits, even for free models',
    models: [
      { id: 'openai/gpt-4.1-mini', name: 'GPT-4.1 mini', note: 'Fast, low cost' },
      { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash', note: 'Fast, low cost' },
      { id: 'anthropic/claude-sonnet-4.5', name: 'Claude Sonnet 4.5', note: 'Balanced' },
    ],
  },
];

export const providerInfo = (id: AiProvider) => PROVIDERS.find((p) => p.id === id)!;
