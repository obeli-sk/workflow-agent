// Multi-provider LLM client. Speaks a provider-neutral message model (see below)
// and routes requests through the discovered model catalog or AGENT_MODELS
// fallback. There are no exec activities; the model always lives
// behind an HTTP endpoint.
//
// obelisk-agent:llm/chat.completion:
//   func(system: string, delta-json: string, tools-json: string, model: string,
//        effort: string, session-id: string, history-length: u32, api: string)
//     -> result<variant {
//          reply(record { content-json: string, stop-reason: string }),
//          rate-limited(record { retry-after-seconds: u32, message: string }),
//        }, string>
//
// Neutral wire types (JSON):
//   message      = { role: "user"|"assistant", content: [block] }
//   block(text)  = { type: "text", text }
//   block(use)   = { type: "tool_use", id, name, input }          // input: object
//   block(result)= { type: "tool_result", tool_use_id, content, is_error? }
//   reasoning blocks, stored unchanged and sent back only to their own API:
//     { type: "thinking"|"redacted_thinking", ... }       // anthropic-messages
//     { type: "openai_reasoning", item }                   // openai-responses
//     { type: "openai_reasoning_details", details: [...] } // openai-chat-completions
//   tool         = { name, description, input_schema }            // input_schema: JSON Schema
//   reply.content-json = JSON array of assistant blocks (text + tool_use)
//   stop-reason  = "end_turn" | "tool_use" | "max_tokens" | "other"
//
// A throw becomes the err arm (hard failure; Obelisk retries per max_retries).
// A 429 is returned in-band as `rate-limited` so the workflow can durably sleep.

const DEFAULT_MAX_TOKENS = 8192;
import { loadMessages } from "./llm-history.js";
import { llmEndpoint, resolveModel } from "../shared/model-catalog.js";

export default async function completion(system, deltaJson, toolsJson, model, effort, sessionId, historyLength, api) {
    const messages = await loadMessages(sessionId, historyLength, deltaJson);
    const tools = parseJson(toolsJson, 'tools-json', []);
    let cfg;
    try { cfg = await resolveModel(model, api); }
    catch (error) { throw String(error.message || error); }
    const level = resolveEffort(effort);
    const toolNames = buildToolNames(tools);

    let result;
    if (cfg.api_type === 'anthropic-messages') result = await callAnthropic(cfg, system, messages, tools, toolNames, level);
    else if (cfg.api_type === 'openai-chat-completions') result = await callOpenAIChat(cfg, system, messages, tools, toolNames, level);
    else if (cfg.api_type === 'openai-responses') result = await callOpenAIResponses(cfg, system, messages, tools, toolNames, level);
    else throw `unknown api_type '${cfg.api_type}' for model '${cfg.id}'`;

    if (result.rate_limited) return { rate_limited: result.rate_limited };
    return { reply: { content_json: JSON.stringify(result.content), stop_reason: result.stop_reason } };
}

// ----- model catalog ----------------------------------------------------------

// AGENT_MODELS is a JSON array of { id, label, api_type, path?, wire_model,
// max_tokens? }. The requested model id selects one entry; an empty id selects
// the first. The endpoint base URL is shared across the whole catalog and comes
// from LLM_BASE_URL; each model's optional `path` is a provider prefix appended
// to it (e.g. "/anthropic/v1"), and each adapter appends its own route
// (/messages, /chat/completions, /responses).
// The endpoint base URL, shared by every model in the catalog. A single catalog
// targets a single endpoint (gateway, OpenRouter, or the local backend); switch
// endpoints by switching both AGENT_MODELS and LLM_BASE_URL together.
function endpointBase() {
    const base = llmEndpoint();
    if (!base) throw 'LLM_BASE_URL is not configured';
    return base;
}
function pathOf(cfg) {
    const p = cfg.path ? String(cfg.path).trim() : '';
    if (!p) return '';
    return (p.startsWith('/') ? p : '/' + p).replace(/\/$/, '');
}
function baseOf(cfg) { return endpointBase() + pathOf(cfg); }
function wireModel(cfg) { return cfg.wire_model || cfg.id; }
function maxTokens(cfg) { return Number.isFinite(cfg.max_tokens) && cfg.max_tokens > 0 ? Math.trunc(cfg.max_tokens) : DEFAULT_MAX_TOKENS; }

// Auth is one shared bearer token for the whole endpoint: send
// `Authorization: Bearer ${LLM_API_KEY}`. Under Obelisk LLM_API_KEY is a
// short-lived placeholder the runtime swaps for the real secret in the outbound
// header (allowed_host.secrets). Unset => no auth header (keyless local backend).
function applyAuth(headers) {
    const key = process.env['LLM_API_KEY'];
    if (key) headers['authorization'] = `Bearer ${key}`;
}

// ----- reasoning effort -------------------------------------------------------

// `effort` is a user-facing reasoning level (shelley vocabulary). One of
// minimal|low|medium|high|xhigh enables extended thinking; anything else (empty,
// "off", "default", unknown) omits the field so the provider uses its own
// default. Each adapter maps the resolved level onto its own wire shape.
const EFFORTS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh']);
function resolveEffort(effort) {
    const e = typeof effort === 'string' ? effort.trim().toLowerCase() : '';
    return EFFORTS.has(e) ? e : '';
}
// Anthropic budget_tokens per level (legacy non-adaptive models); xhigh clamps to
// the high budget since budget-style APIs have no xhigh tier.
const ANTHROPIC_BUDGET = { minimal: 1024, low: 2048, medium: 8192, high: 16384, xhigh: 16384 };
// Claude Opus 4.7+ / Sonnet 5 / Fable 5 require adaptive thinking (output_config
// effort) instead of a token budget. Match on '-'/'.'-delimited tokens so dated
// snapshots ("claude-opus-4-8-20260115") and provider-qualified names
// ("us.anthropic.claude-opus-4-8-v1:0") are covered without false positives.
const ADAPTIVE_MODELS = ['claude-fable-5', 'claude-sonnet-5', 'claude-opus-4-8', 'claude-opus-4-7'];
function useAdaptiveThinking(model) {
    const m = '-' + String(model).replace(/\./g, '-') + '-';
    return ADAPTIVE_MODELS.some((name) => m.includes('-' + name + '-'));
}
// Set extended-thinking fields for the requested level. Adaptive models take
// output_config.effort; budget models take thinking.budget_tokens and require
// max_tokens > budget_tokens, so bump max_tokens if needed.
function applyAnthropicThinking(body, model, level) {
    if (!level) return;
    if (useAdaptiveThinking(model)) {
        body.thinking = { type: 'adaptive' };
        body.output_config = { effort: level };
        return;
    }
    const budget = ANTHROPIC_BUDGET[level];
    if (body.max_tokens <= budget) body.max_tokens = budget + 1024;
    body.thinking = { type: 'enabled', budget_tokens: budget };
}
// chat/completions reasoning_effort accepts low|medium|high on many backends;
// clamp the finer levels the other APIs allow.
function chatEffort(level) {
    if (level === 'minimal') return 'low';
    if (level === 'xhigh') return 'high';
    return level;
}

// ----- anthropic messages -----------------------------------------------------

async function callAnthropic(cfg, system, messages, tools, toolNames, level) {
    const body = {
        model: wireModel(cfg),
        max_tokens: maxTokens(cfg),
        messages: withCacheBreakpoint(encodeMessages(messages, toolNames)),
    };
    applyAnthropicThinking(body, wireModel(cfg), level);
    // Two prompt-cache breakpoints: the system prompt (with the tools before it)
    // stays cached even if a turn adds more blocks than the cache lookback
    // covers, and the end of the conversation caches the history for the next
    // request, which repeats it byte for byte and appends the new messages.
    if (system) body.system = [{ type: 'text', text: system, cache_control: CACHE_CONTROL }];
    if (tools.length > 0) body.tools = tools.map((t) => ({ name: toolNames.encode(t.name), description: t.description, input_schema: t.input_schema }));

    const headers = { 'content-type': 'application/json', accept: 'application/json', 'anthropic-version': '2023-06-01' };
    applyAuth(headers);

    const { data, rate_limited } = await post(`${baseOf(cfg)}/messages`, headers, body);
    if (rate_limited) return { rate_limited };

    // Thinking blocks are kept unchanged and in place: later requests send them
    // back with the rest of the reply, as the API expects during tool use and so
    // the model keeps its earlier reasoning. The OpenAI adapters skip them.
    const content = [];
    for (const block of arr(data.content)) {
        if (block.type === 'thinking' || block.type === 'redacted_thinking') content.push(block);
        else if (block.type === 'text') content.push({ type: 'text', text: String(block.text || '') });
        else if (block.type === 'tool_use') content.push({ type: 'tool_use', id: block.id, name: toolNames.decode(block.name), input: block.input || {} });
    }
    return { content, stop_reason: normalizeStop(data.stop_reason) };
}

// ----- openai chat completions ------------------------------------------------

async function callOpenAIChat(cfg, system, messages, tools, toolNames, level) {
    const wire = [];
    if (system) wire.push({ role: 'system', content: system });
    for (const msg of messages) {
        if (msg.role === 'assistant') {
            const text = textOf(msg);
            const toolCalls = blocks(msg, 'tool_use').map((b) => ({
                id: b.id, type: 'function', function: { name: toolNames.encode(b.name), arguments: JSON.stringify(b.input || {}) },
            }));
            const out = { role: 'assistant', content: text || null };
            if (toolCalls.length > 0) out.tool_calls = toolCalls;
            const details = blocks(msg, 'openai_reasoning_details').flatMap((b) => arr(b.details));
            if (details.length > 0) out.reasoning_details = details;
            wire.push(out);
        } else {
            // A user message may carry text and/or tool_result blocks. Tool results
            // become separate role:"tool" messages in chat completions.
            const text = textOf(msg);
            if (text) wire.push({ role: 'user', content: text });
            for (const b of blocks(msg, 'tool_result')) {
                wire.push({ role: 'tool', tool_call_id: b.tool_use_id, content: String(b.content || '') });
            }
        }
    }

    const body = { model: wireModel(cfg), messages: wire };
    if (level) body.reasoning_effort = chatEffort(level);
    if (tools.length > 0) {
        body.tools = tools.map((t) => ({ type: 'function', function: { name: toolNames.encode(t.name), description: t.description, parameters: t.input_schema } }));
        body.tool_choice = 'auto';
    }

    const headers = { 'content-type': 'application/json', accept: 'application/json' };
    applyAuth(headers);

    const { data, rate_limited } = await post(`${baseOf(cfg)}/chat/completions`, headers, body);
    if (rate_limited) return { rate_limited };

    const choice = arr(data.choices)[0];
    const message = choice ? choice.message : null;
    if (!message) throw `chat response had no choices: ${JSON.stringify(data).slice(0, 500)}`;
    const content = [];
    // Reasoning some backends (OpenRouter) return as reasoning_details, kept
    // unchanged to be sent back on this assistant message. The plain
    // reasoning / reasoning_content strings are not sent back: some backends
    // reject them as input.
    if (arr(message.reasoning_details).length > 0) content.push({ type: 'openai_reasoning_details', details: message.reasoning_details });
    if (typeof message.content === 'string' && message.content) content.push({ type: 'text', text: message.content });
    for (const tc of arr(message.tool_calls)) {
        content.push({ type: 'tool_use', id: tc.id || '', name: toolNames.decode(tc.function?.name || ''), input: parseArgs(tc.function?.arguments) });
    }
    return { content, stop_reason: normalizeStop(choice?.finish_reason) };
}

// ----- openai responses -------------------------------------------------------

async function callOpenAIResponses(cfg, system, messages, tools, toolNames, level) {
    const input = [];
    for (const msg of messages) {
        if (msg.role === 'assistant') {
            // Replay the reply's items in the order they were returned, reasoning
            // included; consecutive text blocks form one assistant message.
            let text = '';
            const flushText = () => {
                if (text) input.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
                text = '';
            };
            for (const b of arr(msg.content)) {
                if (b?.type === 'text') { text += String(b.text || ''); continue; }
                if (b?.type === 'openai_reasoning') { flushText(); input.push(b.item); }
                else if (b?.type === 'tool_use') {
                    flushText();
                    input.push({ type: 'function_call', call_id: b.id, name: toolNames.encode(b.name), arguments: JSON.stringify(b.input || {}) });
                }
            }
            flushText();
        } else {
            const text = textOf(msg);
            if (text) input.push({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] });
            for (const b of blocks(msg, 'tool_result')) {
                input.push({ type: 'function_call_output', call_id: b.tool_use_id, output: String(b.content || '') });
            }
        }
    }

    // store:false keeps the call stateless (we resend the full input each turn and
    // never fetch a stored response); stream:true returns the answer as SSE, which
    // some gateways require. Both are rejected as HTTP 400 otherwise on exe.dev.
    const body = { model: wireModel(cfg), input, store: false, stream: true };
    if (level) {
        // gpt-5.x-codex rejects reasoning.effort="minimal" (HTTP 400); clamp to low.
        const effort = level === 'minimal' && /codex/.test(wireModel(cfg)) ? 'low' : level;
        body.reasoning = { effort };
    }
    if (system) body.instructions = system;
    if (tools.length > 0) {
        body.tools = tools.map((t) => ({ type: 'function', name: toolNames.encode(t.name), description: t.description, parameters: t.input_schema }));
        body.tool_choice = 'auto';
    }

    const headers = { 'content-type': 'application/json', accept: 'text/event-stream' };
    applyAuth(headers);

    const { data, rate_limited } = await postResponsesStream(`${baseOf(cfg)}/responses`, headers, body);
    if (rate_limited) return { rate_limited };

    const content = [];
    let sawToolCall = false;
    for (const item of arr(data.output)) {
        if (item.type === 'reasoning') {
            // Stateless (store:false) reasoning items carry encrypted_content;
            // kept unchanged so later requests send them back in order.
            content.push({ type: 'openai_reasoning', item });
        } else if (item.type === 'function_call') {
            sawToolCall = true;
            content.push({ type: 'tool_use', id: item.call_id || item.id || '', name: toolNames.decode(item.name || ''), input: parseArgs(item.arguments) });
        } else if (item.type === 'message') {
            for (const c of arr(item.content)) {
                if (c.type === 'output_text' && c.text) content.push({ type: 'text', text: String(c.text) });
            }
        }
    }
    const stop = sawToolCall ? 'tool_use' : (data.status === 'incomplete' ? 'max_tokens' : 'end_turn');
    return { content, stop_reason: stop };
}

// ----- http + helpers ---------------------------------------------------------

// Fetch and return the raw response body text, or `rate_limited` on 429. A
// non-2xx status other than 429 is a hard error (Obelisk retries per max_retries).
async function postRaw(url, headers, body) {
    let resp;
    const startedAt = Date.now();
    console.debug(`Fetching from ${url}`);
    try { resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) }); }
    catch (e) {
        console.debug(`Fetch from ${url} failed after ${Date.now() - startedAt}ms: ${String(e)}`);
        throw `LLM request failed: ${String(e)}`;   // network error -> transient retry
    }
    const backendExecutionId = resp.headers?.get?.('x-obelisk-execution-id');
    const backendExecutionLog = backendExecutionId ? `, backend_execution_id=${backendExecutionId}` : '';
    console.debug(`Fetch from ${url} finished in ${Date.now() - startedAt}ms, status=${resp.status}${backendExecutionLog}`);

    if (resp.status === 429) {
        const text = await safeText(resp);
        return { rate_limited: { retry_after_seconds: retryAfterSeconds(resp), message: text.slice(0, 500) } };
    }
    const text = await safeText(resp);
    if (!resp.ok) throw `LLM HTTP ${resp.status}: ${text.slice(0, 1000)}`;
    return { text };
}

async function post(url, headers, body) {
    const { text, rate_limited } = await postRaw(url, headers, body);
    if (rate_limited) return { rate_limited };
    let data;
    try { data = JSON.parse(text); }
    catch (e) { throw `LLM returned non-JSON: ${text.slice(0, 500)}`; }
    return { data };
}

// The Responses API is called with stream:true, so the body is an SSE stream of
// `data: {json}` lines. Each `response.output_item.done` carries a finished output
// item (message / function_call / reasoning); the terminal `response.completed`
// (or .incomplete / .failed) carries the final status. We accumulate the item.done
// items rather than trusting the terminal event's `output`, because some gateways
// (exe.dev) send an empty `output` on that event. Fall back to the terminal
// event's `output` if no item.done events arrived.
async function postResponsesStream(url, headers, body) {
    const { text, rate_limited } = await postRaw(url, headers, body);
    if (rate_limited) return { rate_limited };
    const items = [];
    let terminal = null;
    const seen = {};
    for (const line of text.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        let evt;
        try { evt = JSON.parse(payload); } catch (_) { continue; }
        const type = typeof evt.type === 'string' ? evt.type : '';
        seen[type] = (seen[type] || 0) + 1;
        if (type === 'response.output_item.done' && evt.item) items.push(evt.item);
        else if (type === 'response.completed' || type === 'response.incomplete' || type === 'response.failed') terminal = evt.response || {};
    }
    console.debug(`responses stream events: ${JSON.stringify(seen)}; items=${items.length}`);
    if (terminal && terminal.status === 'failed') throw `LLM stream failed: ${JSON.stringify(terminal.error || {}).slice(0, 500)}`;
    const output = items.length ? items : arr(terminal && terminal.output);
    if (!terminal && output.length === 0) throw `LLM stream had no response event: ${text.slice(0, 500)}`;
    return { data: { output, status: terminal ? terminal.status : 'completed' } };
}

function parseJson(text, label, fallback) {
    if (!text) return fallback;
    try { return JSON.parse(text); }
    catch (e) { throw `${label} is not valid JSON: ${String(e)}`; }
}
function parseArgs(text) {
    if (typeof text !== 'string' || !text) return {};
    try { return JSON.parse(text); } catch (_) { return {}; }
}
function arr(v) { return Array.isArray(v) ? v : []; }
function blocks(msg, type) { return arr(msg && msg.content).filter((b) => b && b.type === type); }
function textOf(msg) { return blocks(msg, 'text').map((b) => String(b.text || '')).join(''); }
const CACHE_CONTROL = { type: 'ephemeral' };
// Marks the last block of the conversation as a cache breakpoint, on a copy.
function withCacheBreakpoint(messages) {
    const last = messages[messages.length - 1];
    if (!last || last.content.length === 0) return messages;
    const content = [...last.content];
    content[content.length - 1] = { ...content[content.length - 1], cache_control: CACHE_CONTROL };
    return [...messages.slice(0, -1), { ...last, content }];
}
// Blocks other APIs stored in a reply; a session keeps one API, but they are
// dropped here rather than sent to the Messages API.
const FOREIGN_BLOCKS = new Set(['openai_reasoning', 'openai_reasoning_details']);
function encodeMessages(messages, toolNames) {
    return arr(messages).map((msg) => ({
        ...msg,
        content: arr(msg.content).filter((block) => !FOREIGN_BLOCKS.has(block?.type)).map((block) => {
            if (!block || block.type !== 'tool_use') return block;
            return { ...block, name: toolNames.encode(block.name) };
        }),
    }));
}
function buildToolNames(tools) {
    const originalToWire = new Map();
    const aliasCandidates = new Map();
    const aliases = new Map();
    const used = new Set();

    for (const tool of arr(tools)) {
        const original = String(tool?.name || '');
        if (!original) continue;
        let wire = safeToolName(original);
        let n = 2;
        while (used.has(wire)) {
            const suffix = '_' + n++;
            wire = safeToolName(original, suffix);
        }
        used.add(wire);
        originalToWire.set(original, wire);
        addAlias(aliasCandidates, original, original);
        addAlias(aliasCandidates, wire, original);
        const tail = original.split('.').pop();
        addAlias(aliasCandidates, tail, original);
        addAlias(aliasCandidates, safeToolName(tail), original);
    }

    for (const [alias, originals] of aliasCandidates) {
        if (originals.size === 1) aliases.set(alias, Array.from(originals)[0]);
    }

    return {
        encode(name) { return originalToWire.get(String(name || '')) || safeToolName(String(name || '')); },
        decode(name) { return aliases.get(String(name || '')) || String(name || ''); },
    };
}
function addAlias(map, alias, original) {
    if (!alias) return;
    let originals = map.get(alias);
    if (!originals) {
        originals = new Set();
        map.set(alias, originals);
    }
    originals.add(original);
}
function safeToolName(name, suffix = '') {
    let base = String(name || '').replace(/[^A-Za-z0-9_-]/g, '_');
    if (!base) base = 'tool';
    const maxBase = 64 - suffix.length;
    if (base.length > maxBase) base = base.slice(0, Math.max(1, maxBase));
    return base + suffix;
}
function normalizeStop(reason) {
    switch (reason) {
        case 'tool_use': case 'tool_calls': return 'tool_use';
        case 'end_turn': case 'stop': return 'end_turn';
        case 'max_tokens': case 'length': return 'max_tokens';
        default: return 'other';
    }
}
function retryAfterSeconds(resp) {
    let raw = '';
    try { raw = resp.headers && resp.headers.get ? (resp.headers.get('retry-after') || '') : ''; } catch (_) { }
    const n = parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : 60;
}
async function safeText(resp) {
    try { return await resp.text(); } catch (_) { return ''; }
}
