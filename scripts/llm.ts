import Anthropic from "@anthropic-ai/sdk";

export type Provider = "anthropic" | "deepseek" | "gemini" | "openai";

const KEY_ENV: Record<Provider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  gemini: "GEMINI_API_KEY",
  // Last on purpose: with no LLM_PROVIDER set, the first provider that has a key wins, and adding OpenAI must not change that.
  openai: "OPENAI_API_KEY",
};

// Defaults are overridable via LLM_MODEL; check each vendor's docs if one is retired.
const DEFAULT_MODEL: Record<Provider, string> = {
  anthropic: "claude-sonnet-5-5",
  deepseek: "deepseek-chat",
  gemini: "gemini-2.5-pro",
  openai: "gpt-5.5",
};

/** A picture sent with the user message (base64, no data: prefix). */
export type LlmImage = { mediaType: string; data: string };

export type LlmResult = { text: string; provider: Provider; model: string; stop: string };

export function pickProvider(): Provider {
  const want = process.env.LLM_PROVIDER as Provider | undefined;
  if (want) {
    if (!(want in KEY_ENV)) throw new Error(`LLM_PROVIDER must be one of: ${Object.keys(KEY_ENV).join(", ")}`);
    if (!process.env[KEY_ENV[want]]) throw new Error(`${KEY_ENV[want]} is not set (needed for LLM_PROVIDER=${want})`);
    return want;
  }
  const found = (Object.keys(KEY_ENV) as Provider[]).find((p) => process.env[KEY_ENV[p]]);
  if (!found) throw new Error(`No API key found. Set one of: ${Object.values(KEY_ENV).join(", ")} in .env`);
  return found;
}

/** Transient failures (network drop, 429, 5xx) are retried with backoff; a 4xx is a real error and is not. */
async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  const delays = [2000, 6000, 15000];
  for (let attempt = 0; ; attempt++) {
    let res: Response | undefined;
    let netErr: unknown;
    try {
      res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    } catch (e) { netErr = e; }
    const transient = netErr !== undefined || res!.status === 429 || res!.status >= 500;
    if (transient && attempt < delays.length) { await new Promise((r) => setTimeout(r, delays[attempt])); continue; }
    if (netErr !== undefined) throw new Error(`network error calling ${new URL(url).host}: ${(netErr as Error).message}`);
    const raw = await res!.text();
    if (!res!.ok) throw new Error(`HTTP ${res!.status} from ${new URL(url).host}: ${raw.slice(0, 500)}`);
    return JSON.parse(raw);
  }
}

export async function callLlm(opts: { system: string; user: string; maxTokens?: number; images?: LlmImage[] }): Promise<LlmResult> {
  const provider = pickProvider();
  const model = process.env.LLM_MODEL || DEFAULT_MODEL[provider];
  const key = process.env[KEY_ENV[provider]]!;
  const maxTokens = opts.maxTokens ?? 16000;

  if (provider === "anthropic") {
    const res = await new Anthropic({ apiKey: key }).messages.create({
      model,
      max_tokens: maxTokens,
      system: opts.system,
      messages: [{
        role: "user",
        content: opts.images?.length
          ? [...opts.images.map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mediaType as "image/png", data: i.data } })), { type: "text" as const, text: opts.user }]
          : opts.user,
      }],
    });
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    return { text, provider, model, stop: String(res.stop_reason) };
  }

  if (provider === "deepseek") {
    // OpenAI-compatible chat API. JSON mode requires the word "json" in the prompt (our system prompt has it).
    const json = await postJson(
      "https://api.deepseek.com/chat/completions",
      { authorization: `Bearer ${key}` },
      {
        model,
        max_tokens: Math.min(maxTokens, 8192),
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: opts.system },
          {
            role: "user",
            content: opts.images?.length
              ? [...opts.images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mediaType};base64,${i.data}` } })), { type: "text", text: opts.user }]
              : opts.user,
          },
        ],
      },
    );
    const choice = json.choices?.[0];
    return { text: choice?.message?.content ?? "", provider, model, stop: String(choice?.finish_reason) };
  }

  if (provider === "openai") {
    // Chat Completions. The gpt-5 family reasons before it answers, and those reasoning tokens count against max_completion_tokens,
    // so the budget is generous: a small one comes back with an empty message.
    const json = await postJson(
      "https://api.openai.com/v1/chat/completions",
      { authorization: `Bearer ${key}` },
      {
        model,
        max_completion_tokens: Math.max(maxTokens, 32000),
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: opts.system },
          {
            role: "user",
            content: opts.images?.length
              ? [...opts.images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mediaType};base64,${i.data}` } })), { type: "text", text: opts.user }]
              : opts.user,
          },
        ],
      },
    );
    const choice = json.choices?.[0];
    const u = json.usage;
    if (u) console.error(`[openai ${model}] tokens in ${u.prompt_tokens}, out ${u.completion_tokens} (reasoning ${u.completion_tokens_details?.reasoning_tokens ?? "?"})`);
    return { text: choice?.message?.content ?? "", provider, model, stop: String(choice?.finish_reason) };
  }

  // gemini
  const json = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { "x-goog-api-key": key },
    {
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: [{ role: "user", parts: [...(opts.images ?? []).map((i) => ({ inlineData: { mimeType: i.mediaType, data: i.data } })), { text: opts.user }] }],
      generationConfig: { maxOutputTokens: maxTokens, responseMimeType: "application/json" },
    },
  );
  const cand = json.candidates?.[0];
  const text = (cand?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
  return { text, provider, model, stop: String(cand?.finishReason) };
}
