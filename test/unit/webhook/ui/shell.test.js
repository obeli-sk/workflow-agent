// Unit tests for the transcript renderer embedded in the served SPA. The
// rendering functions live as browser JS inside the SHELL_HTML template literal
// (not module exports), so the test extracts the served <script>, evaluates it
// in a node:vm sandbox with a minimal DOM stub, and drives the pure
// transcript -> turns/steps functions against a synthetic session projection.

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { htmlShell } from "../../../../src/webhook/ui/shell.js";

process.env.OBELISK_UI_URL = "https://webui.agent.test";

function stubElement() {
    return {
        innerHTML: "", value: "", disabled: false, placeholder: "", textContent: "",
        hidden: false, style: {}, dataset: {},
        addEventListener() {}, removeAttribute() {}, setAttribute() {},
        setSelectionRange() {}, focus() {}, replaceWith() {},
        querySelector() { return null; }, querySelectorAll() { return []; },
        classList: { add() {}, remove() {} },
    };
}

function sandbox() {
    const document = {
        getElementById() { return stubElement(); },
        querySelectorAll() { return []; },
        createElement() { return stubElement(); },
        addEventListener() {},
        hidden: false,
    };
    const window = {
        location: { search: "", href: "http://localhost/" },
        history: { replaceState() {} },
    };
    return {
        document, window,
        setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => {},
        fetch: async () => ({ ok: false, status: 0, json: async () => ({}) }),
        alert: () => {},
        matchMedia: () => ({ matches: false }),
        console, process: { env: {} },
        URL, URLSearchParams, TextDecoder,
        atob: (s) => Buffer.from(s, "base64").toString("binary"),
    };
}

// Load the served browser script, evaluate it, and expose the transcript
// renderer's internals (the `state` lexical and the top-level functions).
// fetchCalls records every URL the evaluated script fetches after load.
async function loadRenderer(globals = {}) {
    const html = await htmlShell().text();
    const marker = "<script>\nconst OBELISK_UI_URL";
    const start = html.indexOf(marker);
    assert.notEqual(start, -1, "served shell must contain the inline SPA script");
    const open = html.indexOf(">", start) + 1;
    const end = html.indexOf("</script>", open);
    const code = html.slice(open, end)
        + "\n;globalThis.__render = { state, mergeTranscript, buildCachedTurns, groupTurns, renderTurnGroup, renderDetail, renderComposer, composerMode, sendComposer, stopAgent, toggleSysprompt, ensureWatch, captureCallScroll, restoreCallScroll, document };";
    const sandboxObj = { ...sandbox(), ...globals };
    const ctx = vm.createContext(sandboxObj);
    vm.runInContext(code, ctx);
    ctx.__render.fetchCalls = [];
    // Reassigning on the contextified sandbox swaps the global the already-
    // evaluated functions resolve `fetch` through at call time.
    sandboxObj.fetch = async (href) => {
        ctx.__render.fetchCalls.push(String(href));
        return { ok: false, status: 0, json: async () => ({}) };
    };
    return ctx.__render;
}

function toolStep(ti, at, durationMs, calls, narration = "", complete = false, step = 0) {
    return {
        reply: { tool_calls: calls },
        narration,
        created_at: at,
        turn_index: ti,
        step,
        duration_milliseconds: durationMs,
        turn_complete: complete,
    };
}

function bashCall(id) {
    return { id, name: "bash", args: { script: "echo hi" } };
}

function bashResult(id, ti, durationMs, step = 0) {
    return { id, turn_index: ti, step, duration_milliseconds: durationMs, ok: { output: [], exit_code: 0 } };
}

// A two-turn session mirroring the run in the task description: turn 0 exhausts
// the step budget (10 tool steps then a turn-limit error), turn 1 finishes with
// a final response after two tool steps.
function twoTurnTranscript() {
    const created = "2026-08-18T10:17:40.548Z";
    const times0 = [
        "2026-08-18T10:17:42.919Z", "2026-08-18T10:17:45.378Z", "2026-08-18T10:17:47.117Z",
        "2026-08-18T10:17:49.163Z", "2026-08-18T10:17:53.771Z", "2026-08-18T10:17:57.051Z",
        "2026-08-18T10:17:58.869Z", "2026-08-18T10:18:00.632Z", "2026-08-18T10:18:02.273Z",
        "2026-08-18T10:18:04.116Z",
    ];
    const durations0 = [1921, 2366, 1631, 1941, 4533, 3207, 1688, 1691, 1547, 1756];
    const replies = [];
    const sentResults = [];
    for (let i = 0; i < 10; i += 1) {
        const id = "bash_" + i;
        replies.push(toolStep(0, times0[i], durations0[i], [bashCall(id)], i === 0 ? "Planning the change." : ""));
        sentResults.push(bashResult(id, 0, [1, 22, 40, 0, 2, 1, 0, 3, 0, 0][i]));
    }
    replies.push({
        reply: { error: "exceeded MAX_STEPS=10 without yielding an assistant response" },
        narration: "",
        created_at: "2026-08-18T10:18:04.181Z",
        turn_index: 0,
        turn_complete: true,
    });

    const goAt = "2026-08-18T10:18:27.493Z";
    replies.push(toolStep(1, "2026-08-18T10:18:32.785Z", 5219, [bashCall("bash_10")], "Let's continue."));
    replies.push(toolStep(1, "2026-08-18T10:18:34.833Z", 1602, [bashCall("bash_11")]));
    replies.push({
        reply: { response: "Done. The background is now blue." },
        narration: "",
        created_at: "2026-08-18T10:18:37.503Z",
        turn_index: 1,
        duration_milliseconds: 2204,
        turn_complete: true,
    });
    sentResults.push(bashResult("bash_10", 1, 379));
    sentResults.push(bashResult("bash_11", 1, 325));

    return {
        transcript: {
            replies,
            user_messages: [{ id: "go-1", text: "go", created_at: goAt, turn_index: 1, sender: { kind: "user", execution_id: null, name: null } }],
            shell_events: [],
            turn_starts: [{ id: "go-1", kind: "prompt", created_at: goAt }],
            sent_results: sentResults,
        },
        created,
        prompt: "change background of the webhook's HTML page, then redeploy",
    };
}

function render(renderer, fixture) {
    renderer.state.transcript = fixture.transcript;
    const turns = renderer.buildCachedTurns(fixture.created, fixture.prompt);
    const groups = renderer.groupTurns(turns);
    return groups.map((g, i) => renderer.renderTurnGroup(g, i));
}

test("groups the flat timeline into turns keyed by turn_index", async () => {
    const renderer = await loadRenderer();
    const fixture = twoTurnTranscript();
    renderer.state.transcript = fixture.transcript;
    const turns = renderer.buildCachedTurns(fixture.created, fixture.prompt);
    const groups = renderer.groupTurns(turns);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].turn_index, 0);
    assert.equal(groups[1].turn_index, 1);
});

test("turn header summarizes step count, tool-call count and total latency", async () => {
    const renderer = await loadRenderer();
    const [turn0, turn1] = render(renderer, twoTurnTranscript());
    // Turn 0: 10 tool steps + a terminal error (the error is not a step).
    assert.match(turn0, /Turn 1 · 10 steps · 10 tool calls/);
    assert.match(turn0, /total 23\.6s/);
    // Turn 1: two tool steps + a turn-complete step; the error/response are the
    // terminal, so total spans the "go" prompt through the response.
    assert.match(turn1, /Turn 2 · 3 steps · 2 tool calls/);
    assert.match(turn1, /total 10\.0s/);
});

test("numbers steps within a turn and keeps each step's LLM latency", async () => {
    const renderer = await loadRenderer();
    const [turn0, turn1] = render(renderer, twoTurnTranscript());
    assert.match(turn0, /Step 1<\/span><span class="latency"[^>]*>LLM 1\.92s/);
    assert.match(turn0, /Step 10<\/span><span class="latency"[^>]*>LLM 1\.76s/);
    assert.match(turn1, /Step 1<\/span><span class="latency"[^>]*>LLM 5\.22s/);
    assert.match(turn1, /Step 2<\/span><span class="latency"[^>]*>LLM 1\.60s/);
    assert.match(turn1, /Step 3<\/span><span class="latency"[^>]*>LLM 2\.20s/);
});

test("a silent step (no narration) still shows its LLM latency", async () => {
    const renderer = await loadRenderer();
    const [turn0] = render(renderer, twoTurnTranscript());
    // Step 2 emitted no narration; its latency (2366ms) must remain visible.
    assert.match(turn0, /Step 2<\/span><span class="latency"[^>]*>LLM 2\.37s/);
});

test("renders the turn-limit error as a terminal event, not a step", async () => {
    const renderer = await loadRenderer();
    const [turn0] = render(renderer, twoTurnTranscript());
    assert.match(turn0, /exceeded MAX_STEPS=10 without yielding an assistant response/);
    // Still only 10 steps despite the trailing error.
    assert.match(turn0, /10 steps/);
});

test("shows the user message and turn complete marker inside the turn", async () => {
    const renderer = await loadRenderer();
    const [, turn1] = render(renderer, twoTurnTranscript());
    assert.match(turn1, /<div class="bubble user">.*go/s);
    assert.match(turn1, /turn complete/);
    // The response renders as markdown (URL-encoded into the hydration source).
    assert.match(turn1, /data-source="Done\./);
});

// Mirrors run E_01M0YQJ2PKF7PYDGXDMBEK7675: "and a diagram" was typed while
// the markdown reply's LLM call was still in flight (its start predates the
// message), so the model only saw it on the follow-up call that produced the
// diagram. The transcript must render it between the two responses, even
// though both prompts carry the same turn_index and stream adjacency puts the
// durable user_message event before the markdown reply.
function queuedPromptTranscript() {
    return {
        transcript: {
            replies: [
                {
                    reply: { response: "Here is a markdown document." },
                    narration: "",
                    created_at: "2026-08-26T09:50:36.819Z",
                    turn_index: 1,
                    duration_milliseconds: 16638,
                    turn_complete: false,
                },
                {
                    reply: { response: "Here is a diagram." },
                    narration: "",
                    created_at: "2026-08-26T09:50:55.993Z",
                    turn_index: 1,
                    duration_milliseconds: 19136,
                    turn_complete: true,
                },
            ],
            user_messages: [
                { id: "p1", text: "render a markdown", created_at: "2026-08-26T09:50:20.141Z", turn_index: 1 },
                { id: "p2", text: "and a diagram", created_at: "2026-08-26T09:50:35.485Z", turn_index: 1 },
            ],
            shell_events: [],
            turn_starts: [
                { id: "p1", kind: "prompt", created_at: "2026-08-26T09:50:20.141Z" },
                { id: "p2", kind: "prompt", created_at: "2026-08-26T09:50:35.485Z" },
            ],
            sent_results: [],
        },
        created: "2026-08-26T09:48:57.000Z",
        prompt: "test",
    };
}

test("renders a prompt queued mid-call after the response it raced", async () => {
    const renderer = await loadRenderer();
    const fixture = queuedPromptTranscript();
    renderer.state.transcript = fixture.transcript;
    const turns = renderer.buildCachedTurns(fixture.created, fixture.prompt);
    // The turns array originates inside the vm realm; compare primitives.
    assert.equal(turns.map((t) => t.kind).join(","),
        "user_message,assistant_response,user_message,assistant_response");
    assert.equal(turns[0].text, "render a markdown");
    assert.equal(turns[1].text, "Here is a markdown document.");
    assert.equal(turns[2].text, "and a diagram");
    assert.equal(turns[3].text, "Here is a diagram.");
    // Both prompts belong to the same workflow turn, so they stay in one group.
    const groups = renderer.groupTurns(turns);
    assert.equal(groups.length, 1);
    assert.match(renderTurnGroupHtml(renderer, turns), /turn complete/);
});

test("renders a prompt before a step whose reconstructed start is the same millisecond", async () => {
    const renderer = await loadRenderer();
    const sentAt = "2026-09-13T21:12:16.631375685Z";
    renderer.state.transcript = {
        replies: [toolStep(
            5,
            "2026-09-13T21:12:26.404339016Z",
            9773,
            [bashCall("bash_1"), bashCall("bash_2")],
        )],
        user_messages: [{ id: "p5", text: "create an app", created_at: sentAt, turn_index: 5 }],
        shell_events: [],
        turn_starts: [{ id: "p5", kind: "prompt", created_at: sentAt }],
        sent_results: [],
    };
    const turns = renderer.buildCachedTurns("2026-09-13T21:05:19.302Z", "test");
    assert.equal(turns.map((turn) => turn.kind).join(","), "user_message,tool_calls");
});

function renderTurnGroupHtml(renderer, turns) {
    return renderer.groupTurns(turns)
        .map((g, i) => renderer.renderTurnGroup(g, i))
        .join("");
}

test("renders a shell command raced mid-call after the response it raced", async () => {
    const renderer = await loadRenderer();
    const fixture = queuedPromptTranscript();
    // Typed just after "and a diagram" while the markdown call was still in
    // flight: output landed at :37.100 after a 1.5s run, so it was sent at
    // :35.600, past the markdown call's snapshot (:20.181).
    fixture.transcript.shell_events = [{
        kind: "shell_output",
        id: "shell-1",
        script: "rm foo",
        result: { output: [], exit_code: 0 },
        created_at: "2026-08-26T09:50:37.100Z",
        turn_index: 1,
        duration_milliseconds: 1500,
        turn_complete: false,
    }];
    renderer.state.transcript = fixture.transcript;
    const turns = renderer.buildCachedTurns(fixture.created, fixture.prompt);
    const labels = turns.map((t) => t.kind === "tool_calls" && t.source === "shell"
        ? "shell:" + t.calls[0].args.script
        : t.kind + ":" + (t.text || "")).join("|");
    assert.equal(labels,
        "user_message:render a markdown"
        + "|assistant_response:Here is a markdown document."
        + "|user_message:and a diagram"
        + "|shell:rm foo"
        + "|assistant_response:Here is a diagram.");
    // The command renders as a shell step inside the same single turn group.
    const html = renderTurnGroupHtml(renderer, turns);
    assert.match(html, /shell command/);
    assert.match(html, /rm foo/);
});

test("keeps an input that trails the last step visible at the end", async () => {
    const renderer = await loadRenderer();
    const fixture = queuedPromptTranscript();
    // Turn still open, no follow-up step yet: "and a diagram" has no anchor to
    // precede, so it must remain in view under the markdown response.
    fixture.transcript.replies = fixture.transcript.replies.slice(0, 1);
    renderer.state.transcript = fixture.transcript;
    const turns = renderer.buildCachedTurns(fixture.created, fixture.prompt);
    assert.equal(turns.map((t) => t.kind).join(","),
        "user_message,assistant_response,user_message");
});

test("prints the execution id once and freezes the header block", async () => {
    const renderer = await loadRenderer();
    renderer.state.detail = detailFixture({});
    const unnamed = renderDetailHtml(renderer);
    // Unnamed session: the id is the h2 title; the meta link must not repeat it.
    assert.match(unnamed, /<div class="detail-head"><h2>E_run<\/h2>/);
    assert.match(unnamed, /rel="noopener" title="open in obelisk web UI">web UI<\/a>/);
    assert.doesNotMatch(unnamed, /<code>E_run<\/code><\/a>/);

    renderer.state.detail = detailFixture({ name: "frozen-header" });
    const named = renderDetailHtml(renderer);
    assert.match(named, /<h2>frozen-header<\/h2>/);
    assert.match(named, /rel="noopener" title="open in obelisk web UI"><code>E_run<\/code><\/a>/);
});

test("keeps individual tool-call latencies visible", async () => {
    const renderer = await loadRenderer();
    const [turn0, turn1] = render(renderer, twoTurnTranscript());
    assert.match(turn0, /in 1ms/);
    assert.match(turn1, /in 379ms/);
});

test("renders multiple tool calls emitted by a single step", async () => {
    const renderer = await loadRenderer();
    const fixture = {
        transcript: {
            replies: [toolStep(0, "2026-08-18T10:00:01.000Z", 1200,
                [bashCall("bash_0"), bashCall("bash_1")], "Two at once.")],
            user_messages: [],
            shell_events: [],
            turn_starts: [],
            sent_results: [bashResult("bash_0", 0, 5), bashResult("bash_1", 0, 9)],
        },
        created: "2026-08-18T10:00:00.000Z",
        prompt: "do two things",
    };
    const [turn0] = render(renderer, fixture);
    assert.match(turn0, /Turn 1 · 1 step · 2 tool calls/);
    // Both calls render under the single step.
    assert.equal((turn0.match(/<details class="call"/g) || []).length, 2);
    assert.match(turn0, /in 5ms/);
    assert.match(turn0, /in 9ms/);
});

test("preserves a leading newline in command output (pre-tag guard)", async () => {
    const renderer = await loadRenderer();
    const fixture = {
        transcript: {
            replies: [toolStep(0, "2026-08-18T10:00:01.000Z", 100, [bashCall("bash_0")], "note", true)],
            user_messages: [],
            shell_events: [],
            turn_starts: [],
            sent_results: [{
                id: "bash_0", turn_index: 0, step: 0, duration_milliseconds: 5,
                ok: { output: [{ stdout: "\n[[webhook_endpoint_js]]\n" }], exit_code: 0 },
            }],
        },
        created: "2026-08-18T10:00:00.000Z",
        prompt: "cat deployment.toml",
    };
    const [turn0] = render(renderer, fixture);
    // A bare `<pre>\n[[...` would have its first newline swallowed by the HTML
    // parser; the guard newline the renderer inserts keeps the blank first line.
    assert.match(turn0, /<pre>\n\n\[\[webhook_endpoint_js\]\]/);
});

test("shows the interrupt control on a running bash card only", async () => {
    const renderer = await loadRenderer();
    const fixture = {
        transcript: {
            replies: [toolStep(0, "2026-08-18T10:00:01.000Z", 100,
                [bashCall("bash_live"), bashCall("bash_done")], "working")],
            user_messages: [],
            shell_events: [],
            turn_starts: [],
            sent_results: [bashResult("bash_done", 0, 5)],
            shell_starts: [{ id: "bash_live", offer_id: "E_run.o:9_1", turn_index: 0 }],
        },
        created: "2026-08-18T10:00:00.000Z",
        prompt: "run things",
    };
    const [turn0] = render(renderer, fixture);
    // The running script carries its offer id on a stop button; the finished
    // one does not.
    assert.match(turn0,
        /<button type="button" class="call-interrupt" data-offer="E_run\.o:9_1"[^>]*>stop<\/button>/);
    assert.equal((turn0.match(/call-interrupt/g) || []).length, 1);
    // The completed call keeps its plain ok pill.
    assert.match(turn0, /status-pill ok/);

    // Once the result lands the button disappears (offer id alone is not enough).
    fixture.transcript.sent_results.push(bashResult("bash_live", 0, 900));
    const [resolved] = render(renderer, fixture);
    assert.doesNotMatch(resolved, /call-interrupt/);
});

test("pairs results per step when tool-call ids repeat across steps in a turn", async () => {
    const renderer = await loadRenderer();
    const call = (id, script) => ({ id, name: "bash", args: { script } });
    const result = (id, stdout, step) => ({
        id, turn_index: 0, step, duration_milliseconds: 1,
        ok: { output: [{ stdout }], exit_code: 0 },
    });
    // Two steps in one turn, both starting their ids at call_0 (as a model does
    // per response). Pairing by (turn, step, id) keeps each step's output on its
    // own card; a run-global by-id map would show step 1's output under step 2.
    const fixture = {
        transcript: {
            replies: [
                toolStep(0, "2026-08-18T10:00:01.000Z", 100, [call("call_0", "chat read peer")], "", false, 1),
                toolStep(0, "2026-08-18T10:00:03.000Z", 100,
                    [call("call_0", "chat rename x"), call("call_1", "ls")], "", false, 2),
            ],
            user_messages: [],
            shell_events: [],
            turn_starts: [],
            sent_results: [
                result("call_0", "PEER_TRANSCRIPT", 1),
                result("call_0", "RENAMED_OK", 2),
                result("call_1", "FILE_LISTING", 2),
            ],
        },
        created: "2026-08-18T10:00:00.000Z",
        prompt: "inspect peers",
    };
    const html = render(renderer, fixture).join("");
    assert.match(html, /chat read peer[\s\S]*PEER_TRANSCRIPT/);
    assert.match(html, /chat rename x[\s\S]*RENAMED_OK/);
    // The earlier step's output must not leak past the later step's call.
    assert.doesNotMatch(html, /chat rename x[\s\S]*PEER_TRANSCRIPT/);
});

test("a user-typed running shell command exposes its interrupt offer too", async () => {
    const renderer = await loadRenderer();
    const fixture = {
        transcript: {
            replies: [],
            user_messages: [],
            shell_events: [{
                kind: "shell_output",
                id: "shell-opened-0",
                script: "sleep 30",
                result: { output: [], exit_code: 130, interrupted: "operator" },
                created_at: "2026-08-26T10:00:05.000Z",
                turn_index: 0,
                duration_milliseconds: 4000,
                turn_complete: true,
            }],
            turn_starts: [],
            sent_results: [],
            shell_starts: [{ id: "shell-opened-0", offer_id: "E_run.o:3_1", turn_index: 0 }],
        },
        created: "2026-08-26T10:00:00.000Z",
        prompt: "$ sleep 30",
    };
    renderer.state.transcript = fixture.transcript;
    const turns = renderer.buildCachedTurns(fixture.created, fixture.prompt);
    assert.equal(turns[0].calls[0].offer_id, "E_run.o:3_1");
});

function detailFixture(overrides) {
    return Object.assign({
        id: "E_run",
        status: "finished",
        result_kind: { ok: "" },
        join_name: "",
        created_at: "2026-08-18T10:00:00.000Z",
        prompt: "do the thing",
        backend: "claude-x",
        effort: "",
        system_prompt: null,
        session_started_at: null,
        turns: [],
        final_result: null,
        pending_asks: [],
        input_offer: null,
        agent_working: false,
    }, overrides);
}

// Run fn while getElementById caches stubs by id, so callers can inspect the
// same element objects the renderer wrote to (the sandbox otherwise returns a
// fresh stub per call).
function withCachedElements(renderer, elements, fn) {
    const realGet = renderer.document.getElementById;
    renderer.document.getElementById = (id) => {
        if (!elements[id]) elements[id] = realGet(id);
        return elements[id];
    };
    try {
        fn();
    } finally {
        renderer.document.getElementById = realGet;
    }
}

function renderDetailHtml(renderer) {
    const elements = {};
    withCachedElements(renderer, elements, () => { renderer.renderDetail(); });
    return elements.detail ? elements.detail.innerHTML : "";
}

test("hides the system prompt behind a meta-row link next to logs", async () => {
    const renderer = await loadRenderer();
    renderer.state.detail = detailFixture({
        system_prompt: "You are an agent.\n\n# Shell\n\nRun `help`.",
    });
    const html = renderDetailHtml(renderer);
    // Both meta-row links exist, system prompt first; logs is just "logs".
    const syspromptAt = html.indexOf('id="sysprompt-toggle"');
    const logsAt = html.indexOf('id="logs-toggle"');
    assert.ok(syspromptAt !== -1 && syspromptAt < logsAt);
    assert.match(html, /<button type="button" id="logs-toggle">logs<\/button>/);
    // The prompt itself stays hidden until the link is clicked.
    assert.doesNotMatch(html, /class="call sysprompt"/);
    // Toggling reveals it as markdown (source URL-encoded for hydration).
    const elements = { detail: null };
    withCachedElements(renderer, elements, () => { renderer.toggleSysprompt(); });
    const slot = elements["sysprompt-slot"] ? elements["sysprompt-slot"].innerHTML : "";
    assert.match(slot,
        /<div class="call sysprompt"><div class="label">system prompt<\/div><div class="rendered-markdown" data-source="/);
    assert.match(slot, new RegExp(encodeURIComponent("You are an agent.")));
});

test("shows session creation latency between the opening prompt and turn one", async () => {
    const renderer = await loadRenderer();
    renderer.state.detail = detailFixture({
        created_at: "2026-08-18T10:00:00.000Z",
        session_started_at: "2026-08-18T10:00:01.234Z",
        turns: [{
            kind: "tool_calls",
            calls: [bashCall("bash_0")],
            blocks: [],
            turn_index: 0,
            turn_complete: false,
        }],
    });
    const html = renderDetailHtml(renderer);
    assert.match(html, /Session creation<\/span><span class="latency" title="session creation latency">in 1\.23s<\/span>/);
    const promptAt = html.indexOf('<div class="label">prompt</div>');
    const creationAt = html.indexOf('Session creation');
    const turnAt = html.indexOf('Turn 1');
    assert.ok(promptAt !== -1 && promptAt < creationAt && creationAt < turnAt);
    assert.doesNotMatch(html.slice(0, html.indexOf('<div id="detail-body">')), /session creation latency/);
});

test("omits the system-prompt link for runs recorded before it existed", async () => {
    const renderer = await loadRenderer();
    renderer.state.detail = detailFixture({});
    const html = renderDetailHtml(renderer);
    assert.doesNotMatch(html, /sysprompt-toggle/);
});

test("a finished session disables the composer instead of offering a new conversation", async () => {
    const renderer = await loadRenderer();
    renderer.state.selected = "E_done";
    renderer.state.detail = detailFixture({ status: "finished", result_kind: { err: "cancelled" } });
    const elements = {};
    withCachedElements(renderer, elements, () => { renderer.renderComposer(); });
    assert.equal(renderer.composerMode(), "closed");
    assert.equal(elements["composer-input"].disabled, true);
    assert.equal(elements["composer-send"].disabled, true);
    assert.equal(elements["composer-selects"].style.display, "none");
    assert.match(elements["composer-input"].placeholder, /ended/);
    // Sending must not fall through to creating a fresh session.
    elements["composer-input"].value = "one more try";
    renderer.sendComposer();
    assert.equal(renderer.fetchCalls.length, 0);

    // With no run selected the composer stays in the create-new mode.
    delete renderer.state.detail;
    renderer.state.selected = null;
    withCachedElements(renderer, elements, () => { renderer.renderComposer(); });
    assert.equal(renderer.composerMode(), "new");
    assert.equal(elements["composer-input"].disabled, false);
    assert.equal(elements["composer-selects"].style.display, "flex");
});

test("the stop control only appears while the agent is iterating, and posts an interrupt", async () => {
    const renderer = await loadRenderer();
    renderer.state.selected = "E_run";
    renderer.state.detail = detailFixture({
        status: "running",
        prompt: "",
        input_offer: { id: "E_run.o:3_1" },
        agent_working: true,
    });
    const elements = {};
    withCachedElements(renderer, elements, () => { renderer.renderComposer(); });
    assert.equal(elements["composer-stop"].hidden, false);
    assert.equal(elements["composer-stop"].disabled, false);

    // Idle between turns: nothing to stop, so the control disappears again.
    renderer.state.detail.agent_working = false;
    withCachedElements(renderer, elements, () => { renderer.renderComposer(); });
    assert.equal(elements["composer-stop"].hidden, true);

    renderer.state.detail.agent_working = true;
    await renderer.stopAgent(renderer.state.selected);
    assert.equal(renderer.fetchCalls.length, 1);
    assert.match(renderer.fetchCalls[0], /\/api\/input\/E_run$/);
});

class FakeEventSource {
    static instances = [];
    constructor(url) {
        this.url = url;
        this.closed = false;
        this.listeners = {};
        FakeEventSource.instances.push(this);
    }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    emit(name, data = "{}") { this.listeners[name]?.({ data }); }
    close() { this.closed = true; }
}

test("one watch stream per tab drives detail refreshes and closes on end", async () => {
    FakeEventSource.instances = [];
    const r = await loadRenderer({ EventSource: FakeEventSource, AbortController });
    r.state.selected = "E_1";
    r.state.detail = { status: "locked" };
    r.state.transcript = { workflow_id: "E_1", event_cursor: 5 };
    r.state.runs = [
        { id: "E_1", status: "locked" },
        { id: "E_2", status: "blocked_by_join_set" },
        { id: "E_3", status: "finished" },
    ];
    r.ensureWatch();
    r.ensureWatch();
    assert.equal(FakeEventSource.instances.length, 1);
    const source = FakeEventSource.instances[0];
    assert.equal(source.url, "/api/watch?run=E_1&ids=E_2");

    r.fetchCalls.length = 0;
    source.emit("statuses", JSON.stringify([{ id: "E_1", status: "locked", max_version: 9 }]));
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(r.fetchCalls.some((href) => href.startsWith("/api/runs/E_1")), r.fetchCalls.join(","));

    source.emit("end");
    assert.equal(source.closed, true);
    r.ensureWatch();
    assert.equal(FakeEventSource.instances.length, 1, "an ended stream is not reopened for the same runs");

    r.state.runs.push({ id: "E_4", status: "locked" });
    r.ensureWatch();
    assert.equal(FakeEventSource.instances.length, 2);
    assert.equal(FakeEventSource.instances[1].url, "/api/watch?run=E_1&ids=E_2%2CE_4");
});

test("call output scroll positions survive a transcript rebuild", async () => {
    const r = await loadRenderer();
    const pre = (scrollTop) => ({ scrollTop, scrollLeft: 0 });
    const pane = (cards) => ({
        querySelectorAll: () => cards.map(([key, pres]) => ({ dataset: { key }, querySelectorAll: () => pres })),
    });
    const before = pane([["E_a", [pre(0), pre(120)]], ["E_b", [pre(0)]]]);
    const saved = r.captureCallScroll(before);
    const rebuilt = [pre(0), pre(0)];
    const other = pre(0);
    r.restoreCallScroll(pane([["E_a", rebuilt], ["E_b", [other]]]), saved);
    assert.equal(rebuilt[1].scrollTop, 120);
    assert.equal(rebuilt[0].scrollTop, 0);
    assert.equal(other.scrollTop, 0);
});

test("keeps ask-user questions and answers in order across deltas and a reload", async () => {
    const r = await loadRenderer();
    const initial = {
        workflow_id: "E_run",
        replies: [toolStep(0, "2026-11-17T10:00:01Z", 100, [bashCall("ask")])],
        human_input_events: [{
            kind: "requested", id: "E_ask", question: "Continue?", turn_index: 0,
            created_at: "2026-11-17T10:00:02Z",
        }],
    };
    r.mergeTranscript(initial);
    assert.equal(r.state.transcript.pending_asks.length, 1);
    assert.match(renderTurnGroupHtml(r, r.buildCachedTurns()), /data-source="Continue%3F"/);
    const resolved = {
        workflow_id: "E_run",
        human_input_events: [{
            kind: "resolved", id: "E_ask", answer: "yes <please>", turn_index: 0,
            created_at: "2026-11-17T10:00:03Z",
        }],
        replies: [{
            reply: { response: "Continuing." }, turn_index: 0,
            created_at: "2026-11-17T10:00:05Z", duration_milliseconds: 1000,
        }],
    };
    r.mergeTranscript(resolved);
    assert.equal(r.state.transcript.pending_asks.length, 0);
    const turns = r.buildCachedTurns();
    assert.equal(turns.map((t) => t.kind).join(","), "tool_calls,question,answer,assistant_response");
    const html = renderTurnGroupHtml(r, turns);
    assert.match(html, /<div class="label">answer<\/div><pre>\nyes &lt;please&gt;/);
    r.mergeTranscript({
        ...initial, reset: true,
        replies: [...initial.replies, ...resolved.replies],
        human_input_events: [...initial.human_input_events, ...resolved.human_input_events],
    });
    assert.equal(renderTurnGroupHtml(r, r.buildCachedTurns()), html);
});

test("the ask-user textarea submits on Enter and preserves Shift+Enter", async () => {
    const r = await loadRenderer();
    const listeners = {};
    const textarea = { value: "yes", addEventListener: (name, fn) => { listeners[name] = fn; } };
    let submits = 0;
    const form = {
        dataset: { child: "E_ask" }, addEventListener() {},
        querySelector: () => textarea, requestSubmit: () => { submits += 1; },
    };
    const main = stubElement();
    main.querySelectorAll = (selector) => selector === 'form.ask' ? [form] : [];
    r.state.detail = detailFixture({ pending_asks: [{ id: "E_ask", question: "Continue?" }] });
    withCachedElements(r, { detail: main }, () => { r.renderDetail(); });
    let prevented = 0;
    const key = (value, shiftKey = false) => listeners.keydown({
        key: value, shiftKey, preventDefault: () => { prevented += 1; },
    });
    key("Enter");
    assert.equal(submits, 1);
    assert.equal(prevented, 1);
    key("Enter", true);
    key("a");
    assert.equal(submits, 1);
    assert.equal(prevented, 1);
});
