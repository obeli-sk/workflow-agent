// Prompt caching needs each request to repeat the previous one byte for byte
// and only append to it. These tests replay a growing conversation the way the
// session workflow drives it: each call sends its new messages as the delta,
// and the accepted exchange is appended to llm_history before the next call.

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
    return { status, ok: status >= 200 && status < 300, headers: { get: () => null }, text: async () => text };
}

// Hrana answer for the llm_history query: `idx, delta_json, content_json` rows.
function historyRows(history, length) {
    const text = (value) => ({ type: "text", value });
    const rows = history.slice(0, length).map((entry, idx) => [
        { type: "integer", value: String(idx) }, text(entry.delta_json), text(entry.content_json),
    ]);
    const result = { cols: [{ name: "idx" }, { name: "delta_json" }, { name: "content_json" }], rows };
    return JSON.stringify({
        results: [
            { type: "ok", response: { type: "batch", result: { step_results: [result], step_errors: [null] } } },
            { type: "ok", response: { type: "close" } },
        ],
    });
}

const ANTHROPIC_TOOL_TURN = [
    { type: "thinking", thinking: "Need the page first.", signature: "sig_0" },
    { type: "redacted_thinking", data: "opaque" },
    { type: "text", text: "Fetching." },
    { type: "tool_use", id: "call_1", name: "fetch_url", input: { url: "https://example.test/" } },
];

const CHAT_REASONING = [
    { type: "reasoning.text", text: "Need the page first.", signature: "sig_0", id: "r_0", format: "anthropic-claude-v1", index: 0 },
    { type: "reasoning.encrypted", data: "opaque", id: "r_1", format: "anthropic-claude-v1", index: 1 },
];
const RESPONSES_REASONING = { type: "reasoning", id: "rs_0", summary: [{ type: "summary_text", text: "Need the page." }], encrypted_content: "opaque" };

// The provider's answer to request `n`: a tool call first, then text.
const REPLIES = {
    "anthropic-messages": (n) => JSON.stringify(n === 0
        ? { content: ANTHROPIC_TOOL_TURN, stop_reason: "tool_use" }
        : { content: [{ type: "thinking", thinking: "", signature: `sig_${n}` }, { type: "text", text: `answer ${n}` }], stop_reason: "end_turn" }),
    "openai-chat-completions": (n) => JSON.stringify({
        choices: [n === 0
            ? { message: { content: "Fetching.", reasoning: "Need the page first.", reasoning_details: CHAT_REASONING, tool_calls: [{ id: "call_1", type: "function", function: { name: "fetch_url", arguments: "{\"url\":\"https://example.test/\"}" } }] }, finish_reason: "tool_calls" }
            : { message: { content: `answer ${n}` }, finish_reason: "stop" }],
    }),
    "openai-responses": (n) => {
        const items = n === 0
            ? [RESPONSES_REASONING, { type: "message", content: [{ type: "output_text", text: "Fetching." }] }, { type: "function_call", call_id: "call_1", name: "fetch_url", arguments: "{\"url\":\"https://example.test/\"}" }]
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
    const keys = ["AGENT_MODELS", "LLM_BASE_URL", "LLM_API_KEY", "DATABASE_URL"];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const previousFetch = globalThis.fetch;
    process.env.AGENT_MODELS = JSON.stringify([{ id: "test-model", api_type: api }]);
    process.env.LLM_BASE_URL = "http://llm.test/v1";
    process.env.DATABASE_URL = "http://db.test";
    delete process.env.LLM_API_KEY;

    const history = [];
    const bodies = [];
    globalThis.fetch = async (url, init) => {
        const body = init?.body ? JSON.parse(init.body) : null;
        if (url === "http://llm.test/v1/models") return response(404, "");
        if (url === "http://db.test/v2/pipeline") {
            const args = body.requests[0].batch.steps[0].stmt.named_args;
            const length = Number(args.find((arg) => arg.name === "length").value.value);
            return response(200, historyRows(history, length));
        }
        bodies.push(body);
        return response(200, REPLIES[api](bodies.length - 1));
    };
    try {
        for (const delta of DELTAS) {
            const deltaJson = JSON.stringify(delta);
            const result = await completion(SYSTEM, deltaJson, TOOLS, "test-model", "", "E_test", history.length, api);
            history.push({ delta_json: deltaJson, content_json: result.reply.content_json });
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

test("anthropic-messages: thinking blocks go back unchanged with the reply", async () => {
    const [, second] = await converse("anthropic-messages");
    assert.deepEqual(second.messages[1], { role: "assistant", content: ANTHROPIC_TOOL_TURN });
});

test("openai-chat-completions: reasoning_details go back unchanged on the assistant message", async () => {
    const [, second] = await converse("openai-chat-completions");
    const assistant = second.messages.find((message) => message.role === "assistant");
    assert.deepEqual(assistant.reasoning_details, CHAT_REASONING);
    assert.equal(assistant.reasoning, undefined);
});

test("openai-responses: reasoning items go back unchanged, in the order returned", async () => {
    const [, second] = await converse("openai-responses");
    assert.deepEqual(second.input.slice(1, 4).map((item) => item.type), ["reasoning", "message", "function_call"]);
    assert.deepEqual(second.input[1], RESPONSES_REASONING);
});

test("reasoning stored by another API is not sent to anthropic-messages", async () => {
    // A history row written by the Responses adapter, replayed to Anthropic.
    const bodies = [];
    const keys = ["AGENT_MODELS", "LLM_BASE_URL"];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const previousFetch = globalThis.fetch;
    process.env.AGENT_MODELS = JSON.stringify([{ id: "test-model", api_type: "anthropic-messages" }]);
    process.env.LLM_BASE_URL = "http://llm.test/v1";
    globalThis.fetch = async (url, init) => {
        if (url.endsWith("/models")) return response(404, "");
        bodies.push(JSON.parse(init.body));
        return response(200, REPLIES["anthropic-messages"](1));
    };
    try {
        const delta = [
            user("fetch the page"),
            { role: "assistant", content: [{ type: "openai_reasoning", item: RESPONSES_REASONING }, { type: "openai_reasoning_details", details: CHAT_REASONING }, { type: "text", text: "Done." }] },
            user("thanks"),
        ];
        await completion(SYSTEM, JSON.stringify(delta), TOOLS, "test-model", "", "E_test", 0, "anthropic-messages");
    } finally {
        globalThis.fetch = previousFetch;
        for (const key of keys) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    }
    assert.deepEqual(bodies[0].messages[1], { role: "assistant", content: [{ type: "text", text: "Done." }] });
});
