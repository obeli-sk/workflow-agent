// Prompt caching needs each request to repeat the previous one byte for byte
// and only append to it. These tests replay a growing conversation the way the
// chat workflow drives it: each call sends its new messages as the delta, and
// names the earlier accepted LLM executions whose events hold the history.

import { test } from "node:test";
import assert from "node:assert/strict";
import completion from "../../../src/activity/llm-chat.js";

const SYSTEM = "You are a test agent.";
const TOOLS = JSON.stringify([
    { name: "fetch_url", description: "Fetch a URL", input_schema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } },
]);
const user = (text) => ({ role: "user", content: [{ type: "text", text }] });
const toolResult = (id, content) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content, is_error: false }] });

// Turn deltas: a prompt answered with a tool call, its result answered with
// text, then a follow-up prompt.
const DELTAS = [[user("fetch the page")], [toolResult("call_1", "{\"status\":200}")], [user("and again")]];

function response(status, text) {
    return { status, ok: status >= 200 && status < 300, headers: { get: () => null }, text: async () => text, json: async () => JSON.parse(text) };
}

// Obelisk's batch events answer: each execution's Created params carry the
// delta it was sent, its Finished retval the reply.
function historyEvents(history, ids) {
    return JSON.stringify(ids.map((id) => {
        const entry = history.find((e) => e.id === id);
        return {
            execution_id: id,
            created: { version: 0, event: { created: { params: [SYSTEM, entry.delta_json, TOOLS, "test-model", "", []] } } },
            finished: { version: 2, event: { finished: { retval: { ok: { value: { reply: { content_json: entry.content_json } } } } } } },
        };
    }));
}

// The provider's answer to request `n`: a tool call first, then text.
const REPLIES = {
    "anthropic-messages": (n) => JSON.stringify(n === 0
        ? { content: [{ type: "text", text: "Fetching." }, { type: "tool_use", id: "call_1", name: "fetch_url", input: { url: "https://example.test/" } }], stop_reason: "tool_use" }
        : { content: [{ type: "text", text: `answer ${n}` }], stop_reason: "end_turn" }),
    "openai-chat-completions": (n) => JSON.stringify({
        choices: [n === 0
            ? { message: { content: "Fetching.", tool_calls: [{ id: "call_1", type: "function", function: { name: "fetch_url", arguments: "{\"url\":\"https://example.test/\"}" } }] }, finish_reason: "tool_calls" }
            : { message: { content: `answer ${n}` }, finish_reason: "stop" }],
    }),
    "openai-responses": (n) => {
        const items = n === 0
            ? [{ type: "message", content: [{ type: "output_text", text: "Fetching." }] }, { type: "function_call", call_id: "call_1", name: "fetch_url", arguments: "{\"url\":\"https://example.test/\"}" }]
            : [{ type: "message", content: [{ type: "output_text", text: `answer ${n}` }] }];
        const events = [
            ...items.map((item) => ({ type: "response.output_item.done", item })),
            { type: "response.completed", response: { status: "completed" } },
        ];
        return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
    },
};

// Runs the conversation against `api` and returns each request body as sent.
async function converse(api) {
    const keys = ["AGENT_MODELS", "LLM_BASE_URL", "LLM_API_KEY", "OBELISK_API_URL", "OBELISK_API_TOKEN"];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const previousFetch = globalThis.fetch;
    process.env.AGENT_MODELS = JSON.stringify([{ id: "test-model", api_type: api }]);
    process.env.LLM_BASE_URL = "http://llm.test/v1";
    process.env.OBELISK_API_URL = "http://obelisk.test";
    process.env.OBELISK_API_TOKEN = "token";
    delete process.env.LLM_API_KEY;

    const history = [];
    const bodies = [];
    globalThis.fetch = async (url, init) => {
        const body = init?.body ? JSON.parse(init.body) : null;
        if (url === "http://llm.test/v1/models") return response(404, "");
        if (url === "http://obelisk.test/v1/executions/events/batch") return response(200, historyEvents(history, body.execution_ids));
        bodies.push(body);
        return response(200, REPLIES[api](bodies.length - 1));
    };
    try {
        for (const delta of DELTAS) {
            const deltaJson = JSON.stringify(delta);
            const result = await completion(SYSTEM, deltaJson, TOOLS, "test-model", "", history.map((e) => e.id), api);
            history.push({ id: `E_llm_${history.length}`, delta_json: deltaJson, content_json: result.reply.content_json });
        }
    } finally {
        globalThis.fetch = previousFetch;
        for (const key of keys) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    }
    assert.equal(bodies.length, DELTAS.length);
    return bodies;
}

// A request's cacheable prefix in render order, one serialized entry per item.
// The moving conversation breakpoint is not part of the cached content.
function prefixItems(api, body) {
    const head = { tools: body.tools, model: body.model };
    if (api === "anthropic-messages") return [head, body.system, ...withoutCacheControl(body.messages)].map((item) => JSON.stringify(item));
    if (api === "openai-chat-completions") return [head, ...body.messages].map((item) => JSON.stringify(item));
    return [head, body.instructions, ...body.input].map((item) => JSON.stringify(item));
}

function withoutCacheControl(messages) {
    return messages.map((message) => ({
        ...message,
        content: message.content.map(({ cache_control, ...block }) => block),
    }));
}

function assertAppendOnly(api, bodies) {
    for (let n = 1; n < bodies.length; n++) {
        const before = prefixItems(api, bodies[n - 1]);
        const after = prefixItems(api, bodies[n]);
        assert.ok(after.length > before.length, `request ${n} adds to the conversation`);
        assert.deepEqual(after.slice(0, before.length), before, `request ${n} repeats request ${n - 1} as its prefix`);
    }
}

for (const api of ["anthropic-messages", "openai-chat-completions", "openai-responses"]) {
    test(`${api}: each request extends the previous one unchanged`, async () => {
        assertAppendOnly(api, await converse(api));
    });
}

test("anthropic-messages: breakpoints on the system prompt and the end of the conversation", async () => {
    for (const body of await converse("anthropic-messages")) {
        assert.deepEqual(body.system, [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }]);
        const marked = body.messages.flatMap((message, m) =>
            message.content.flatMap((block, b) => (block.cache_control ? [[m, b]] : [])));
        const lastMessage = body.messages.length - 1;
        assert.deepEqual(marked, [[lastMessage, body.messages[lastMessage].content.length - 1]]);
        assert.deepEqual(body.messages[lastMessage].content.at(-1).cache_control, { type: "ephemeral" });
    }
});
