import { withTimeout } from "./with-timeout.js";

const MODELS_TIMEOUT_MS = 10_000;

export function configuredModels() {
    return agentModels().map((entry) => ({ ...entry, api_type: entry.api_type || DEFAULT_API }));
}

// AGENT_MODELS entries as written, so an explicit api_type can be told from the default.
function agentModels() {
    const raw = process.env.AGENT_MODELS;
    if (!raw || !raw.trim()) throw new Error("AGENT_MODELS is not configured");
    let catalog;
    try { catalog = JSON.parse(raw); }
    catch (error) { throw new Error(`AGENT_MODELS is not valid JSON: ${String(error)}`); }
    if (!Array.isArray(catalog)) throw new Error("AGENT_MODELS must be a JSON array");
    return catalog.map((entry, index) => {
        if (!entry || typeof entry.id !== "string" || !entry.id) {
            throw new Error(`AGENT_MODELS[${index}] has no string id`);
        }
        return { ...entry, label: entry.label || entry.id };
    });
}

// A model's API: the session's explicit choice wins, then the AGENT_MODELS entry, then the first
// supported API the Obelisk LLM gateway advertises in `obelisk_apis`, then chat completions.
export const APIS = ["openai-chat-completions", "openai-responses", "anthropic-messages"];
const DEFAULT_API = "openai-chat-completions";
const GATEWAY_APIS = {
    openai_chat: "openai-chat-completions",
    openai_responses: "openai-responses",
    anthropic_messages: "anthropic-messages",
};

// Supported APIs advertised for a discovered model, preferred first.
function advertisedApis(model) {
    if (!Array.isArray(model.obelisk_apis)) return [];
    return [...new Set(model.obelisk_apis.map((api) => GATEWAY_APIS[api]).filter(Boolean))];
}

// LLM_BASE_URL is the API base URL including its version path, as OpenAI SDKs
// expect, e.g. "https://openrouter.ai/api/v1"; it is also the allowed_host url_prefix.
export function llmEndpoint() {
    const base = process.env.LLM_BASE_URL;
    if (!base) return "";
    return String(base).trim().replace(/\/+$/, "");
}

export async function loadModelCatalog() {
    let configured = [];
    let configurationError;
    try { configured = agentModels(); }
    catch (error) { configurationError = error; }
    const base = llmEndpoint();
    if (base) {
        try {
            const headers = { accept: "application/json" };
            if (process.env.LLM_API_KEY) headers.authorization = `Bearer ${process.env.LLM_API_KEY}`;
            console.debug(`Discovering models from ${base}/models`);
            const payload = await withTimeout(MODELS_TIMEOUT_MS, async (signal) => {
                const response = await fetch(`${base}/models`, { headers, signal });
                return response.ok ? JSON.parse(await response.text()) : null;
            });
            if (payload) {
                const discovered = Array.isArray(payload.data)
                    ? payload.data.filter((model) => model && typeof model.id === "string" && model.id)
                    : [];
                if (discovered.length) {
                    return discovered.map((model) => {
                        const prior = configured.find((entry) => (entry.wire_model || entry.id) === model.id);
                        const apis = advertisedApis(model);
                        return {
                            ...prior,
                            id: prior?.id || model.id,
                            label: model.display_name || model.name || prior?.label || model.id,
                            api_type: prior?.api_type || apis[0] || DEFAULT_API,
                            apis,
                            wire_model: model.id,
                            is_default: !!model.is_default,
                        };
                    }).sort((a, b) => Number(b.is_default) - Number(a.is_default));
                }
            }
        } catch (_) {}
    }
    if (configurationError) throw configurationError;
    return configured.map((entry) => ({ ...entry, api_type: entry.api_type || DEFAULT_API }));
}

export async function resolveModel(model, api) {
    const catalog = await loadModelCatalog();
    const id = typeof model === "string" ? model.trim() : "";
    let config = id ? catalog.find((entry) => entry.id === id || entry.wire_model === id) : catalog[0];
    if (!config && id) {
        // backcompat: pre-discovery sessions (Obelisk 0.42.0-rc.12) retain configured model ids.
        try { config = configuredModels().find((entry) => entry.id === id); } catch (_) {}
    }
    if (!config) throw new Error(id ? `model '${id}' is not in the model catalog` : "No models available from discovery or AGENT_MODELS");
    if (api) {
        if (!APIS.includes(api)) throw new Error(`api must be one of: ${APIS.join("|")}`);
        config = { ...config, api_type: api };
    }
    console.debug(`model '${config.id}' uses ${config.api_type}${api ? " (selected)" : ""}`);
    return config;
}

