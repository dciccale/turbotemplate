import {
  createOpenAI,
  type OpenAILanguageModelResponsesOptions,
} from "@ai-sdk/openai";
import { defaultSettingsMiddleware, wrapLanguageModel } from "ai";
import { env } from "../_generated/server";

export const DEFAULT_ASSISTANT_MODEL = "gpt-6-luna";
export const ASSISTANT_MAX_STEPS = 10;

export function getAssistantModelId(): string {
  const override = env.ASSISTANT_MODEL?.trim();
  return override || DEFAULT_ASSISTANT_MODEL;
}

function createProvider() {
  return createOpenAI({
    apiKey: env.ASSISTANT_OPENAI_API_KEY || env.OPENAI_API_KEY || undefined,
  });
}

/** Built per run so key and model rotation apply immediately. */
export function createAssistantModel() {
  const openai = createProvider();
  const options = {
    store: false,
    forceReasoning: true,
    reasoningSummary: null,
    reasoningEffort: "medium",
  } satisfies OpenAILanguageModelResponsesOptions;

  return wrapLanguageModel({
    model: openai(getAssistantModelId()),
    middleware: defaultSettingsMiddleware({
      settings: {
        maxOutputTokens: 8_192,
        providerOptions: { openai: options },
      },
    }),
  });
}

export function createTitleModel() {
  const openai = createProvider();
  const options = {
    store: false,
    forceReasoning: true,
    reasoningSummary: null,
    reasoningEffort: "low",
  } satisfies OpenAILanguageModelResponsesOptions;

  return wrapLanguageModel({
    model: openai(getAssistantModelId()),
    middleware: defaultSettingsMiddleware({
      settings: {
        maxOutputTokens: 128,
        providerOptions: { openai: options },
      },
    }),
  });
}
