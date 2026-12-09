import assert from "node:assert/strict";
import test from "node:test";
import { loadModelCatalog, resolveModel } from "../../../src/shared/model-catalog.js";
import completion from "../../../src/activity/llm-chat.js";
import { loadModels } from "../../../src/webhook/lib/models.js";

async function withEndpoint(catalog, fetcher, run, baseUrl = "http://llm.test/v1/") {
    const keys = ["AGENT_MODELS", "LLM_BASE_URL", "LLM_API_KEY"];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const previousFetch = globalThis.fetch;
    process.env.AGENT_MODELS = catalog;
    process.env.LLM_BASE_URL = baseUrl;
    process.env.LLM_API_KEY = "test-key";
    globalThis.fetch = fetcher;
    try { await run(); }
    finally {
        globalThis.fetch = previousFetch;
        for (const key of keys) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    }
}

const response = (body, status = 200) => ({
    status,
    ok: status < 400,
    text: async () => typeof body === "string" ? body : JSON.stringify(body),
});

test("discovery works without a configured catalog and supplies the picker and LLM request", async () => {
    const calls = [];
    await withEndpoint("[]", async (url, options) => {
        calls.push({ url, options });
        assert.equal(options.headers.authorization, "Bearer test-key");
        if (url.endsWith("/models")) {
            return response({ data: [{ id: "codex/discovered", display_name: "Discovered", is_default: true }] });
        }
        assert.equal(url, "http://llm.test/v1/chat/completions");
        assert.equal(JSON.parse(options.body).model, "codex/discovered");
        return response({ choices: [{ message: { content: "hello" }, finish_reason: "stop" }] });
    }, async () => {
        assert.deepEqual((await loadModels()).models, [{ id: "codex/discovered", label: "Discovered", api_type: "openai-chat-completions", apis: [] }]);
        const result = await completion("", JSON.stringify([{ role: "user", content: [{ type: "text", text: "hi" }] }]), "[]", "codex/discovered", "", "E_test", 0);
        assert.equal(JSON.parse(result.reply.content_json)[0].text, "hello");
        assert.equal(calls[0].url, "http://llm.test/v1/models");
    });
});

test("discovery preserves configured wire adapters and aliases, and prefers advertised defaults", async () => {
    const configured = [{ id: "legacy", wire_model: "provider/model", api_type: "openai-responses", path: "/gateway", max_tokens: 100 }];
    await withEndpoint(JSON.stringify(configured), async () => response({ data: [
        { id: "other/model" }, { id: "provider/model", display_name: "Provider model", is_default: true },
    ] }), async () => {
        const catalog = await loadModelCatalog();
        assert.equal(catalog[0].id, "legacy");
        const config = await resolveModel("provider/model");
        assert.equal(config.api_type, "openai-responses");
        assert.equal(config.path, "/gateway");
        assert.equal(config.max_tokens, 100);
        assert.equal((await resolveModel("legacy")).wire_model, "provider/model");
    });
});

test("discovery labels models by display_name (Anthropic-shaped) or name (OpenAI-shaped)", async () => {
    await withEndpoint("[]", async () => response({ data: [
        { id: "a/x", display_name: "X" }, { id: "default", name: "Y (default)" }, { id: "c/z" },
    ] }), async () => {
        assert.deepEqual((await loadModels()).models.map((m) => m.label), ["X", "Y (default)", "c/z"]);
    });
});

test("a path in LLM_BASE_URL applies to discovery and model requests, before a model's own path", async () => {
    const urls = [];
    const configured = [{ id: "sonnet", wire_model: "anthropic/sonnet", api_type: "anthropic-messages", path: "/anthropic/v1" }];
    await withEndpoint(JSON.stringify(configured), async (url) => {
        urls.push(url);
        if (url.endsWith("/models")) return response({ data: [{ id: "anthropic/sonnet" }] });
        return response({ content: [{ type: "text", text: "hi" }], stop_reason: "end_turn" });
    }, async () => {
        await completion("", JSON.stringify([{ role: "user", content: [{ type: "text", text: "hi" }] }]), "[]", "sonnet", "", "E_test", 0);
        assert.deepEqual(urls, ["http://llm.test/api/models", "http://llm.test/api/anthropic/v1/messages"]);
    }, "http://llm.test/api/");
});

test("discovered models default to chat completions and take the selected API", async () => {
    await withEndpoint("[]", async () => response({ data: [{ id: "gpt-6-luna", owned_by: "chatgpt" }] }), async () => {
        assert.equal((await resolveModel("gpt-6-luna")).api_type, "openai-chat-completions");
        assert.equal((await resolveModel("gpt-6-luna", "openai-responses")).api_type, "openai-responses");
        await assert.rejects(resolveModel("gpt-6-luna", "bogus"), /api must be one of/);
    });
});

test("advertised gateway APIs choose the default API unless configured or selected", async () => {
    const configured = [{ id: "pinned", api_type: "openai-chat-completions" }];
    await withEndpoint(JSON.stringify(configured), async () => response({ data: [
        { id: "claude-x", obelisk_apis: ["future_api", "anthropic_messages", "openai_chat"] },
        { id: "pinned", obelisk_apis: ["openai_responses"] },
        { id: "unknown", obelisk_apis: ["future_api"] },
    ] }), async () => {
        const claude = await resolveModel("claude-x");
        assert.equal(claude.api_type, "anthropic-messages");
        assert.deepEqual(claude.apis, ["anthropic-messages", "openai-chat-completions"]);
        assert.equal((await resolveModel("claude-x", "openai-chat-completions")).api_type, "openai-chat-completions");
        assert.equal((await resolveModel("pinned")).api_type, "openai-chat-completions");
        assert.equal((await resolveModel("unknown")).api_type, "openai-chat-completions");
    });
});

test("unavailable, empty, or malformed discovery falls back to the configured catalog", async () => {
    const configured = [{ id: "configured", api_type: "anthropic-messages", wire_model: "claude-model" }];
    const failures = [
        async () => response("", 404),
        async () => response({ data: [] }, 503),
        async () => { throw new Error("connection refused"); },
        async () => response("not JSON"),
        async () => response({ data: [] }),
        async () => response({ data: [{ id: null }] }),
    ];
    for (const fetcher of failures) {
        await withEndpoint(JSON.stringify(configured), fetcher, async () => {
            assert.equal((await loadModelCatalog())[0].id, "configured");
            assert.equal((await resolveModel("configured")).api_type, "anthropic-messages");
        });
    }
});

test("existing session aliases remain usable when the discovered list contains only explicit models", async () => {
    await withEndpoint(JSON.stringify([{ id: "codex", api_type: "openai-chat-completions" }]), async () => response({ data: [{ id: "codex/new-model" }] }), async () => {
        assert.equal((await loadModelCatalog())[0].id, "codex/new-model");
        assert.equal((await resolveModel("codex")).id, "codex");
    });
});

test("a discovered catalog is usable even when the configured fallback is invalid", async () => {
    await withEndpoint("not JSON", async () => response({ data: [{ id: "discovered" }] }), async () => {
        assert.equal((await resolveModel("discovered")).id, "discovered");
    });
});

test("LLM activity returns a string error when neither catalog has the selected model", async () => {
    await withEndpoint("[]", async () => response("", 404), async () => {
        await assert.rejects(
            completion("", "[]", "[]", "missing", "", "E_test", 0),
            (error) => typeof error === "string" && error.includes("not in the model catalog"),
        );
    });
});
