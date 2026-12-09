import assert from "node:assert/strict";
import test from "node:test";
import { loadModelCatalog, resolveModel } from "../../../src/shared/model-catalog.js";
import completion from "../../../src/activity/llm-chat.js";
import { loadModels } from "../../../src/webhook/lib/models.js";

async function withEndpoint(fetcher, run, baseUrl = "http://llm.test/v1/") {
    const previous = process.env.LLM_BASE_URL;
    const previousFetch = globalThis.fetch;
    process.env.LLM_BASE_URL = baseUrl;
    globalThis.fetch = fetcher;
    try { await run(); }
    finally {
        globalThis.fetch = previousFetch;
        if (previous === undefined) delete process.env.LLM_BASE_URL;
        else process.env.LLM_BASE_URL = previous;
    }
}

const response = (body, status = 200) => ({
    status,
    ok: status < 400,
    text: async () => typeof body === "string" ? body : JSON.stringify(body),
});

test("the integration's models supply the picker and the LLM request, without a key", async () => {
    const calls = [];
    await withEndpoint(async (url, options) => {
        calls.push({ url, options });
        assert.equal(options.headers.authorization, undefined);
        if (url.endsWith("/models")) {
            return response({ data: [{ id: "codex/discovered", display_name: "Discovered" }] });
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

test("`default` comes first, is sent as is, and keeps the model it stands for", async () => {
    const bodies = [];
    await withEndpoint(async (url, options) => {
        if (url.endsWith("/models")) {
            return response({ data: [
                { id: "other/model" },
                { id: "default", display_name: "Default (Claude)", is_default: true, obelisk_model: "anthropic/claude-x", obelisk_apis: ["anthropic_messages"] },
            ] });
        }
        bodies.push(JSON.parse(options.body));
        return response({ content: [{ type: "text", text: "hi" }], stop_reason: "end_turn" });
    }, async () => {
        const catalog = await loadModelCatalog();
        assert.deepEqual(catalog.map((m) => m.id), ["default", "other/model"]);
        assert.equal(catalog[0].model, "anthropic/claude-x");
        assert.equal(catalog[1].model, "other/model");
        assert.equal((await resolveModel("")).id, "default");
        await completion("", JSON.stringify([{ role: "user", content: [{ type: "text", text: "hi" }] }]), "[]", "default", "", "E_test", 0);
        assert.equal(bodies[0].model, "default");
    });
});

test("models are labeled by display_name (Anthropic-shaped) or name (OpenAI-shaped)", async () => {
    await withEndpoint(async () => response({ data: [
        { id: "a/x", display_name: "X" }, { id: "b/y", name: "Y" }, { id: "c/z" },
    ] }), async () => {
        assert.deepEqual((await loadModels()).models.map((m) => m.label), ["X", "Y", "c/z"]);
    });
});

test("a path in LLM_BASE_URL applies to listing and model requests", async () => {
    const urls = [];
    await withEndpoint(async (url) => {
        urls.push(url);
        if (url.endsWith("/models")) return response({ data: [{ id: "anthropic/sonnet", obelisk_apis: ["anthropic_messages"] }] });
        return response({ content: [{ type: "text", text: "hi" }], stop_reason: "end_turn" });
    }, async () => {
        await completion("", JSON.stringify([{ role: "user", content: [{ type: "text", text: "hi" }] }]), "[]", "anthropic/sonnet", "", "E_test", 0);
        assert.deepEqual(urls, ["http://llm.test/api/models", "http://llm.test/api/messages"]);
    }, "http://llm.test/api/");
});

test("models without advertised APIs default to chat completions and take the selected API", async () => {
    await withEndpoint(async () => response({ data: [{ id: "gpt-6-luna", owned_by: "chatgpt" }] }), async () => {
        assert.equal((await resolveModel("gpt-6-luna")).api_type, "openai-chat-completions");
        assert.equal((await resolveModel("gpt-6-luna", "openai-responses")).api_type, "openai-responses");
        await assert.rejects(resolveModel("gpt-6-luna", "bogus"), /api must be one of/);
    });
});

test("advertised APIs choose the default API unless one is selected", async () => {
    await withEndpoint(async () => response({ data: [
        { id: "claude-x", obelisk_apis: ["future_api", "anthropic_messages", "openai_chat"] },
        { id: "unknown", obelisk_apis: ["future_api"] },
    ] }), async () => {
        const claude = await resolveModel("claude-x");
        assert.equal(claude.api_type, "anthropic-messages");
        assert.deepEqual(claude.apis, ["anthropic-messages", "openai-chat-completions"]);
        assert.equal((await resolveModel("claude-x", "openai-chat-completions")).api_type, "openai-chat-completions");
        assert.equal((await resolveModel("unknown")).api_type, "openai-chat-completions");
    });
});

test("an unavailable, empty or malformed model list is an error naming the integration", async () => {
    const failures = [
        [async () => response("", 404), /Cannot list models from the LLM integration at http:\/\/llm.test\/v1: HTTP 404/],
        [async () => response({ data: [] }, 503), /Cannot list models .*HTTP 503/],
        [async () => { throw new Error("connection refused"); }, /Cannot list models .*connection refused/],
        [async () => response("not JSON"), /Cannot list models/],
        [async () => response({ data: [] }), /lists no models/],
        [async () => response({ data: [{ id: null }] }), /lists no models/],
    ];
    for (const [fetcher, expected] of failures) {
        await withEndpoint(fetcher, async () => {
            await assert.rejects(loadModelCatalog(), expected);
            assert.deepEqual((await loadModels()).models, []);
        });
    }
});

test("LLM activity returns a string error when the integration does not list the selected model", async () => {
    await withEndpoint(async () => response({ data: [{ id: "listed" }] }), async () => {
        await assert.rejects(
            completion("", "[]", "[]", "missing", "", "E_test", 0),
            (error) => typeof error === "string" && error.includes("model 'missing' is not listed by the LLM integration"),
        );
    });
});
