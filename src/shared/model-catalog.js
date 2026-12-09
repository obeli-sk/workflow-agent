import { withTimeout } from "./with-timeout.js";

const MODELS_TIMEOUT_MS = 10_000;

// A model's API: the session's explicit choice wins, then the first supported API the LLM
// integration advertises in `obelisk_apis`, then chat completions.
export const APIS = ["openai-chat-completions", "openai-responses", "anthropic-messages"];
const DEFAULT_API = "openai-chat-completions";
const GATEWAY_APIS = {
    openai_chat: "openai-chat-completions",
    openai_responses: "openai-responses",
    anthropic_messages: "anthropic-messages",
};

// Supported APIs advertised for a listed model, preferred first.
function advertisedApis(model) {
    if (!Array.isArray(model.obelisk_apis)) return [];
    return [...new Set(model.obelisk_apis.map((api) => GATEWAY_APIS[api]).filter(Boolean))];
}

// LLM_BASE_URL is the LLM integration's URL including its version path: the cloud's
// http://127.0.0.1:9190/v1, or `obelisknet-local serve` on the same address. The integration
// authenticates to the provider, so requests carry no key.
export function llmEndpoint() {
    const base = process.env.LLM_BASE_URL;
    if (!base) return "";
    return String(base).trim().replace(/\/+$/, "");
}

// The integration's models: `default` (the account's default model) first when configured.
export async function loadModelCatalog() {
    const base = llmEndpoint();
    if (!base) throw new Error("LLM_BASE_URL is not configured");
    console.debug(`Listing models from ${base}/models`);
    let payload;
    try {
        payload = await withTimeout(MODELS_TIMEOUT_MS, async (signal) => {
            const response = await fetch(`${base}/models`, { headers: { accept: "application/json" }, signal });
            const text = await response.text();
            if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`);
            return JSON.parse(text);
        });
    } catch (error) {
        throw new Error(`Cannot list models from the LLM integration at ${base}: ${String(error?.message || error)}`);
    }
    const listed = Array.isArray(payload?.data)
        ? payload.data.filter((model) => model && typeof model.id === "string" && model.id)
        : [];
    if (!listed.length) throw new Error(`The LLM integration at ${base} lists no models`);
    return listed.map((model) => {
        const apis = advertisedApis(model);
        return {
            id: model.id,
            // The model `default` stands for, so per-model request shapes can apply to it.
            model: typeof model.obelisk_model === "string" && model.obelisk_model ? model.obelisk_model : model.id,
            label: model.display_name || model.name || model.id,
            api_type: apis[0] || DEFAULT_API,
            apis,
            is_default: !!model.is_default,
        };
    }).sort((a, b) => Number(b.is_default) - Number(a.is_default));
}

export async function resolveModel(model, api) {
    const catalog = await loadModelCatalog();
    const id = typeof model === "string" ? model.trim() : "";
    let config = id ? catalog.find((entry) => entry.id === id) : catalog[0];
    if (!config) throw new Error(`model '${id}' is not listed by the LLM integration`);
    if (api) {
        if (!APIS.includes(api)) throw new Error(`api must be one of: ${APIS.join("|")}`);
        config = { ...config, api_type: api };
    }
    console.debug(`model '${config.id}' uses ${config.api_type}${api ? " (selected)" : ""}`);
    return config;
}
