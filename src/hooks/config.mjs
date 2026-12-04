import { PROVIDER, PROVIDER_NAME, MODEL_BASE, modelsTable } from "../context.mjs"

export function configHook() {
  return async (providerConfig) => {
    providerConfig.provider ??= {}
    const existing = providerConfig.provider[PROVIDER] && typeof providerConfig.provider[PROVIDER] === "object"
      ? providerConfig.provider[PROVIDER]
      : {}
    const models = { ...modelsTable(), ...(existing.models ?? {}) }
    providerConfig.provider[PROVIDER] = {
      ...existing,
      name: existing.name || PROVIDER_NAME,
      npm: existing.npm || "@ai-sdk/openai-compatible",
      api: existing.api || MODEL_BASE,
      models,
    }
  }
}