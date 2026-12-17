# Grok token-limit investigation

## Official xAI sources

- Chat Completions API reference: https://docs.x.ai/developers/rest-api-reference/inference/chat-completions
  - `max_completion_tokens` is an upper bound for visible output tokens; it does not include reasoning or function-call tokens.
  - If omitted, xAI documents a default of 128,000; larger values may be set only when supported by the model.
  - `max_tokens` is deprecated in favor of `max_completion_tokens`.
  - The request model is selected by the `model` field and model-specific limits apply.
- Model catalog: https://docs.x.ai/developers/models
  - Current catalog documents model-specific context windows; e.g. Grok 4.7 is listed with a 500k-token context.
  - Therefore a gateway/free model can have a smaller context/output ceiling than the generic API default; clients must not blindly send a global token default.

## Repository evidence

- `app/lib/phone/operator/phone_operator_config.dart` resolves a declared model's `maxTokens`, then provider `defaultMaxTokens`, then `piAiDefaultMaxTokens`.
- It passes that ceiling into `PhoneOperatorModel.maxOutputTokens`; the wire key for OpenAI-compatible requests defaults to `max_completion_tokens`.
- A model-specific `ProviderModelSpec.maxTokens` and `ModelOverride.maxTokens` already exist and round-trip through provider settings APIs, but the UI path appears not to expose editing yet.
- Reasoning-disabled phone requests clamp output to `math.min(2000, ceiling)`; this is not the source of a 65536 request.
- Host settings fixtures contain large generic values such as `maxTokens: 256000`, so a host/provider route can send an oversized completion budget to a smaller Grok/free model.
- The user-visible error says the request's `max_completion_tokens` exceeds the model-specific maximum 65536, confirming the provider rejected a request budget above the model limit before generation.
