// The single-page-app shell: one static HTML document (inline CSS + browser
// JS) that boots the polling UI. The browser script is embedded as a template
// literal, so it deliberately avoids backticks and ${...} in its own code.

export function htmlShell() {
    const uiUrl = process.env["OBELISK_UI_URL"].replace(/\/$/, "");
    const html = SHELL_HTML.replace("__OBELISK_UI_URL__", uiUrl);
    return new Response(html, {
        status: 200,
        headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store, max-age=0",
        },
    });
}

const SHELL_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<title>obelisk-agent</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&display=swap">
<style>
  :root {
    color-scheme: light;
    --bg: #f6f7f9; --panel: #fff; --sunken: #f1f3f6; --line: #e3e6eb; --line-strong: #d3d8e0;
    --text: #17191c; --muted: #6b7280; --faint: #9aa1ac;
    --accent: #3b5bdb; --accent-hover: #2f4ac0; --accent-bg: #edf1fd; --accent-line: #c9d4f8;
    --ok: #1f7a43; --ok-bg: #e8f5ed; --ok-line: #bfe0cb;
    --err: #c0362c; --err-bg: #fdeeec; --err-line: #f3c4be;
    --warn: #a15c00; --warn-bg: #fdf3e2; --warn-line: #efd3a2;
    --think: #6a4fb3; --think-bg: #f7f4fd; --think-line: #e3dbf5;
    --code-bg: #f4f5f8;
    --shadow: 0 1px 2px rgba(16, 24, 40, 0.05);
    --shadow-lg: 0 4px 16px rgba(16, 24, 40, 0.08), 0 1px 3px rgba(16, 24, 40, 0.06);
    --radius: 10px;
    --sans: Inter, -apple-system, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    --mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --column: 880px;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      color-scheme: dark;
      --bg: #111317; --panel: #181b20; --sunken: #1e2228; --line: #2a2f37; --line-strong: #363c46;
      --text: #e6e8eb; --muted: #9aa2ae; --faint: #6e7682;
      --accent: #7b96ff; --accent-hover: #93a9ff; --accent-bg: #1d2540; --accent-line: #33406b;
      --ok: #5cc98a; --ok-bg: #16281e; --ok-line: #24452f;
      --err: #ff8478; --err-bg: #2d1a19; --err-line: #55302c;
      --warn: #f0b155; --warn-bg: #2b2213; --warn-line: #4d3c1d;
      --think: #b9a4f2; --think-bg: #1f1b2c; --think-line: #362e4f;
      --code-bg: #14171b;
      --shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
      --shadow-lg: 0 4px 18px rgba(0, 0, 0, 0.45);
    }
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body { font: 14px/1.55 var(--sans); color: var(--text); background: var(--bg); display: flex; -webkit-font-smoothing: antialiased; }
  code, pre, kbd { font-family: var(--mono); }
  button { font: inherit; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

  /* Sidebar */
  aside { width: 288px; flex-shrink: 0; border-right: 1px solid var(--line); background: var(--panel); display: flex; flex-direction: column; }
  aside header { padding: 1.1rem 1rem 0.9rem; }
  aside header h1 { margin: 0 0 0.9rem; font-size: 0.95rem; font-weight: 700; letter-spacing: -0.01em; display: flex; align-items: center; gap: 0.55em; }
  aside header h1::before { content: ""; width: 1.35rem; height: 1.35rem; border-radius: 6px; background: linear-gradient(135deg, var(--accent), #8b5cf6); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.15); }
  #new-convo { width: 100%; padding: 0.55em 0.9em; font-weight: 600; cursor: pointer; border: 1px solid var(--accent); background: var(--accent); color: #fff; border-radius: 8px; box-shadow: var(--shadow); transition: background 0.15s; }
  #new-convo:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
  .runs { flex: 1; overflow-y: auto; padding: 0.2rem 0.5rem 1rem; }
  .run-item { display: block; position: relative; padding: 0.55rem 0.7rem 0.55rem 1.55rem; margin: 1px 0; border-radius: 8px; cursor: pointer; text-decoration: none; color: inherit; transition: background 0.12s; }
  .run-item::before { content: ""; position: absolute; left: 0.65rem; top: 0.95rem; width: 7px; height: 7px; border-radius: 50%; background: var(--faint); }
  .run-item:has(.status.working)::before { background: var(--warn); animation: workpulse 1.2s ease-in-out infinite; }
  .run-item:has(.status.awaiting)::before { background: var(--accent); }
  .run-item:has(.status.paused)::before { background: var(--accent); opacity: 0.5; }
  .run-item:has(.status.finished)::before { background: var(--ok); }
  .run-item:has(.status.err)::before, .run-item:has(.status.permanently_failed)::before { background: var(--err); }
  .run-item:hover { background: var(--sunken); }
  .run-item.active { background: var(--accent-bg); }
  .run-item.child { margin-left: 1rem; }
  .run-item.child .run-prompt { font-size: 0.85rem; color: var(--muted); }
  .run-prompt { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .run-meta { color: var(--muted); font-size: 0.78em; margin-top: 0.1em; display: flex; justify-content: space-between; gap: 0.5em; }
  .run-meta .status { font-weight: 500; }
  .status.finished { color: var(--ok); }
  .status.pending_now, .status.locked, .status.unfinished, .status.working { color: var(--warn); }
  .status.paused { color: var(--accent); }
  .status.awaiting { color: var(--accent); font-weight: 600; }
  .status.timeout, .status.permanently_failed, .status.permanently_timed_out, .status.err { color: var(--err); }
  .ago { color: var(--faint); font-size: 0.95em; }
  .stuck-banner { display: block; margin: 0 0.5rem 0.4rem; padding: 0.5rem 0.7rem; border: 1px solid var(--err-line); background: var(--err-bg); color: var(--err); border-radius: 8px; font-size: 0.82em; text-decoration: none; }
  .stuck-banner:hover { text-decoration: underline; }
  .stuck-banner[hidden] { display: none; }
  .stuck-notice { margin: 0 0 1rem; padding: 0.7rem 0.9rem; border: 1px solid var(--err-line); background: var(--err-bg); color: var(--err); border-radius: 8px; font-size: 0.9em; }

  /* Main pane */
  main { flex: 1; display: flex; flex-direction: column; overflow: hidden; min-width: 0; }
  /* No padding on the scroller: a sticky child cannot leave the scroll
     container's content box, so top padding would leave a strip above the
     frozen header where scrolled content shows through. */
  #detail { flex: 1; overflow-y: auto; scroll-behavior: auto; }
  #detail-body { max-width: calc(var(--column) + 4rem); margin: 0 auto; padding: 1rem 2rem 2rem; }
  main .empty { color: var(--muted); margin-top: 6rem; text-align: center; font-size: 0.95rem; }
  main h2 { margin: 0; font-size: 1.1rem; font-weight: 650; letter-spacing: -0.01em; }
  /* Frozen session header: spans the pane via its own padding (the scroller
     itself is unpadded, see #detail). */
  .detail-head { position: sticky; top: 0; z-index: 10; background: color-mix(in srgb, var(--bg) 88%, transparent); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); padding: 0.9rem 2rem 0.75rem; border-bottom: 1px solid var(--line); }
  .detail-head h2 { margin: 0 0 0.35rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { color: var(--muted); font-size: 0.82em; display: flex; flex-wrap: wrap; align-items: center; gap: 0.15em 0.35em; }
  .meta code { font-size: 0.95em; background: var(--sunken); border: 1px solid var(--line); padding: 0.05em 0.45em; border-radius: 5px; }
  .meta .status { font-weight: 600; }
  .meta a { color: var(--accent); text-decoration: none; }
  .meta a:hover { text-decoration: underline; }
  .meta a code { color: var(--accent); }
  .meta button, .meta #cancel-confirm { border: 1px solid var(--line); background: var(--panel); color: var(--text); cursor: pointer; padding: 0.15em 0.65em; border-radius: 6px; font-size: 0.95em; text-decoration: none; transition: background 0.12s, border-color 0.12s; }
  .meta button:hover { background: var(--sunken); border-color: var(--line-strong); }
  .meta #cancel-btn { color: var(--err); }
  .meta #cancel-btn:hover { background: var(--err-bg); border-color: var(--err-line); }
  .meta #cancel-confirm { color: #fff; background: var(--err); border-color: var(--err); font-weight: 600; }

  /* Transcript */
  .label { font-size: 0.7em; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; margin-bottom: 0.3em; }
  .latency { margin-left: auto; color: var(--faint); font: 11px/1.2 var(--mono); white-space: nowrap; }
  .bubble { padding: 0.75em 1em; border-radius: var(--radius); margin: 0.6em 0; }
  .bubble-head, .response-head { display: flex; align-items: baseline; gap: 0.7em; margin-bottom: 0.2em; }
  .bubble-head .label, .response-head .key { margin-bottom: 0; }
  .bubble pre { margin: 0; white-space: pre-wrap; word-break: break-word; font: inherit; }
  .bubble.user { background: var(--accent-bg); border: 1px solid var(--accent-line); margin-left: auto; max-width: 85%; width: fit-content; min-width: 40%; }
  .bubble.user .label { color: var(--accent); }
  .bubble.peer { background: var(--panel); border: 1px solid var(--line); border-left: 3px solid var(--accent); }
  .bubble.peer .label { text-transform: none; overflow-wrap: anywhere; }
  .peer-execution-id { display: block; margin-bottom: 0.45em; font: 0.8em var(--mono); color: var(--muted); overflow-wrap: anywhere; }
  .bubble.final { background: var(--ok-bg); border: 1px solid var(--ok-line); }
  .bubble.error { background: var(--err-bg); border: 1px solid var(--err-line); color: var(--err); }
  .bubble.thinking { background: none; border: 0; border-left: 2px solid var(--think-line); border-radius: 0; padding: 0.1em 0 0.1em 0.85em; color: var(--muted); }
  .bubble.thinking .label { color: var(--think); }
  .bubble.markdown { background: var(--panel); border: 1px solid var(--line); box-shadow: var(--shadow); padding: 0.9em 1.15em; }
  .bubble.markdown .label { display: none; }
  .bubble.markdown .bubble-head { margin-bottom: 0; }
  .rendered-markdown { overflow-wrap: anywhere; }
  .rendered-markdown > :first-child { margin-top: 0; }
  .rendered-markdown > :last-child { margin-bottom: 0; }
  .rendered-markdown p, .rendered-markdown ul, .rendered-markdown ol { margin: 0.5em 0; }
  .rendered-markdown h1, .rendered-markdown h2, .rendered-markdown h3 { font-size: 1.02em; margin: 1em 0 0.4em; }
  .rendered-markdown a { color: var(--accent); }
  .rendered-markdown pre { padding: 0.7em 0.9em; background: var(--code-bg); border: 1px solid var(--line); border-radius: 8px; overflow-x: auto; font: 12.5px/1.5 var(--mono); }
  .rendered-markdown :not(pre) > code { font-size: 0.88em; background: var(--code-bg); border: 1px solid var(--line); padding: 0.05em 0.35em; border-radius: 4px; }
  .rendered-markdown table { border-collapse: collapse; display: block; overflow-x: auto; }
  .rendered-markdown th, .rendered-markdown td { border: 1px solid var(--line); padding: 0.3em 0.6em; }
  .rendered-markdown blockquote { margin: 0.5em 0; padding-left: 0.9em; border-left: 3px solid var(--line-strong); color: var(--muted); }
  .bubble.mermaid-block { overflow-x: auto; background: #fff; border: 1px solid var(--line); }
  .bubble.mermaid-block svg { max-width: 100%; height: auto; }
  .bubble.mermaid-block .render-error { color: var(--err); white-space: pre-wrap; }
  .turn { margin: 1.4em 0; }
  .turn-header { display: flex; align-items: baseline; gap: 0.7em; font-weight: 600; color: var(--muted); font-size: 0.78em; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 0.5em; padding-bottom: 0.4em; border-bottom: 1px solid var(--line); }
  .turn-header .latency { text-transform: none; letter-spacing: 0; }
  .turn.session-creation .turn-header { border-bottom: 0; padding-bottom: 0; }
  /* Steps form a timeline: a rail with one node per step. */
  .step { position: relative; margin: 0; padding: 0.15em 0 0.7em 1.4em; border-left: 1px solid var(--line-strong); margin-left: 0.35em; }
  .step:last-child { border-left-color: transparent; }
  .step::before { content: ""; position: absolute; left: -5px; top: 0.45em; width: 9px; height: 9px; border-radius: 50%; background: var(--panel); border: 2px solid var(--line-strong); }
  .step:has(.turn-final)::before { border-color: var(--ok); background: var(--ok); }
  .step:has(.status-pill.err)::before { border-color: var(--err); }
  .step:has(.status-pill.pending)::before { border-color: var(--warn); animation: workpulse 1.2s ease-in-out infinite; }
  .step-header { display: flex; align-items: baseline; gap: 0.7em; font-weight: 600; color: var(--muted); font-size: 0.78em; margin-bottom: 0.25em; }
  .turn-final { display: inline-block; font-size: 0.68em; font-weight: 600; color: var(--ok); background: var(--ok-bg); border: 1px solid var(--ok-line); padding: 0.05em 0.6em; border-radius: 99px; text-transform: uppercase; letter-spacing: 0.06em; margin-bottom: 0.1em; }

  /* Tool calls */
  .calls { display: flex; flex-direction: column; gap: 0.4em; margin-top: 0.35em; }
  .call { border: 1px solid var(--line); border-radius: 8px; background: var(--panel); box-shadow: var(--shadow); overflow: hidden; }
  .call summary { padding: 0.45em 0.75em; cursor: pointer; display: flex; gap: 0.6em; align-items: center; list-style: none; min-width: 0; }
  .call summary::-webkit-details-marker { display: none; }
  .call summary::before { content: ""; flex-shrink: 0; width: 0.4em; height: 0.4em; border-right: 1.5px solid var(--faint); border-bottom: 1.5px solid var(--faint); transform: rotate(-45deg); transition: transform 0.15s; margin-right: 0.1em; }
  .call[open] summary::before { transform: rotate(45deg); }
  .call summary:hover { background: var(--sunken); }
  .call[open] summary { border-bottom: 1px solid var(--line); }
  .call summary code { font-weight: 600; color: var(--accent); font-size: 0.9em; }
  .call summary .call-preview { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font: 12px/1.4 var(--mono); }
  .call[open] summary .call-preview { visibility: hidden; }
  .call summary .child-link { font: 11px/1 var(--mono); color: var(--muted); text-decoration: none; padding: 0.2em 0.45em; border-radius: 4px; background: var(--sunken); }
  .call summary .child-link:hover { color: var(--accent); }
  .call summary .call-meta { margin-left: auto; display: flex; align-items: center; gap: 0.5em; flex-shrink: 0; }
  .call summary .call-meta .latency { margin-left: 0; }
  .status-pill { font-size: 0.72em; font-weight: 600; padding: 0.1em 0.55em; border-radius: 99px; text-transform: uppercase; letter-spacing: 0.04em; }
  .status-pill.ok { background: var(--ok-bg); color: var(--ok); }
  .status-pill.err { background: var(--err-bg); color: var(--err); }
  .status-pill.pending { background: var(--warn-bg); color: var(--warn); }
  .call summary .call-interrupt { border: 1px solid var(--err-line); background: var(--panel); color: var(--err); cursor: pointer; padding: 0.1em 0.6em; border-radius: 6px; font-size: 0.8em; font-weight: 600; }
  .call summary .call-interrupt:hover { background: var(--err-bg); }
  .call summary .call-interrupt:disabled { opacity: 0.5; cursor: default; }
  .call .args, .call .result { padding: 0.1em 0.75em 0.65em; }
  .call pre { margin: 0; padding: 0.55em 0.8em; background: var(--code-bg); border: 1px solid var(--line); border-radius: 6px; font: 12px/1.5 var(--mono); white-space: pre-wrap; word-break: break-word; max-height: 18em; overflow-y: auto; }
  .call pre + pre { margin-top: 0.3em; }
  .call pre.stderr { color: var(--err); background: var(--err-bg); border-color: var(--err-line); }
  .call .args .key, .call .result .key { color: var(--muted); font-size: 0.7em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; margin: 0.6em 0 0.25em; }
  .sysprompt { margin: 0.4em 0 1.2em; }
  .sysprompt .label { padding: 0.6em 0.9em 0; }
  .sysprompt .rendered-markdown { padding: 0.2em 0.9em 0.8em; font-size: 0.88em; max-height: 50vh; overflow-y: auto; }

  /* Questions, logs, errors */
  form.ask { background: var(--warn-bg); border: 1px solid var(--warn-line); border-radius: var(--radius); padding: 0.9em 1em; margin: 1.4em 0; box-shadow: var(--shadow); }
  form.ask p { margin: 0 0 0.5em; font-weight: 600; }
  form.ask .ask-question { margin-bottom: 0.6em; font-weight: 600; }
  form.ask textarea { width: 100%; min-height: 4em; padding: 0.5em 0.7em; border: 1px solid var(--warn-line); border-radius: 8px; font: inherit; background: var(--panel); color: var(--text); }
  form.ask button { margin-top: 0.5em; padding: 0.4em 1.1em; font-weight: 600; cursor: pointer; border: 1px solid var(--accent); background: var(--accent); color: #fff; border-radius: 8px; }
  .logs { border: 1px solid #262a31; border-radius: var(--radius); background: #0f1115; color: #d5d9df; margin: 0.4em 0 1.2em; overflow: hidden; }
  .logs .logs-head { padding: 0.5em 0.9em; border-bottom: 1px solid #262a31; display: flex; justify-content: space-between; font-size: 0.82em; color: #9aa2ae; }
  .logs .logs-head button { color: #9cb4ff; border: 0; background: none; cursor: pointer; }
  .logs pre { margin: 0; padding: 0.8em 0.9em; max-height: 32em; overflow: auto; white-space: pre-wrap; word-break: break-word; font: 12px/1.5 var(--mono); }
  .logs .source { color: #7f9cc6; }
  .logs .level-error { color: #ff9b9b; }
  .logs .level-warn { color: #ffd27d; }
  .err-box { background: var(--err-bg); border: 1px solid var(--err-line); color: var(--err); padding: 0.65em 0.95em; border-radius: 8px; margin: 1em 0; }

  /* Composer */
  #composer { padding: 0.4rem 2rem 1.1rem; background: linear-gradient(to bottom, transparent, var(--bg) 0.6rem); }
  #composer > * { max-width: var(--column); margin-left: auto; margin-right: auto; }
  #composer-form { background: var(--panel); border: 1px solid var(--line-strong); border-radius: 14px; box-shadow: var(--shadow-lg); padding: 0.55rem 0.6rem 0.55rem 0.9rem; transition: border-color 0.15s, box-shadow 0.15s; }
  #composer-form:focus-within { border-color: var(--accent); box-shadow: var(--shadow-lg), 0 0 0 3px var(--accent-bg); }
  #composer form textarea { display: block; width: 100%; resize: none; min-height: 1.6em; max-height: 40vh; padding: 0.35em 0; border: 0; outline: none; background: transparent; color: var(--text); font: inherit; field-sizing: content; }
  #composer form textarea::placeholder { color: var(--faint); }
  #composer form textarea:disabled { cursor: not-allowed; }
  .composer-row { display: flex; gap: 0.5em; align-items: center; margin-top: 0.35em; }
  .composer-selects { display: flex; gap: 0.4em; flex: 1; flex-wrap: wrap; min-width: 0; }
  #composer select { padding: 0.3em 0.5em; border: 1px solid var(--line); border-radius: 7px; font: inherit; font-size: 0.85em; background: var(--sunken); color: var(--text); max-width: 100%; cursor: pointer; }
  #composer-send, #composer-stop { margin-left: auto; padding: 0.42em 1.15em; font-weight: 600; cursor: pointer; border-radius: 9px; transition: background 0.15s, opacity 0.15s; }
  #composer-send { border: 1px solid var(--accent); background: var(--accent); color: #fff; }
  #composer-send:hover:not(:disabled) { background: var(--accent-hover); }
  #composer-send:disabled { opacity: 0.4; cursor: not-allowed; }
  #composer-stop { border: 1px solid var(--err-line); background: var(--panel); color: var(--err); }
  #composer-stop:hover { background: var(--err-bg); }
  #composer-stop:disabled { opacity: 0.5; cursor: not-allowed; }
  #composer-stop[hidden] { display: none; }
  #composer-stop:not([hidden]) + #composer-send { margin-left: 0; }
  /* Named working-indicator, not .working: session-state.js also uses "working" as the status span's CSS class, and this display:flex rule matched it too. */
  .working-indicator { display: flex; align-items: center; gap: 0.5em; margin-bottom: 0.45em; padding-left: 0.3em; color: var(--warn); font-size: 0.82em; font-weight: 600; }
  .working-indicator[hidden] { display: none; }
  .working-indicator .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--warn); animation: workpulse 1s ease-in-out infinite; }
  @keyframes workpulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.35; transform: scale(0.7); } }

  @media (max-width: 760px) {
    aside { width: 220px; }
    #detail-body, .detail-head, #composer { padding-left: 1rem; padding-right: 1rem; }
  }
  #toggle-runs { display: none; }
  @media (max-width: 760px) {
    body { flex-direction: column; height: 100dvh; overflow: hidden; }
    aside { width: auto; max-height: 45dvh; border-right: 0; border-bottom: 1px solid var(--line); }
    aside header { display: flex; align-items: center; gap: 0.5rem; padding: 0.4rem 0.75rem; padding-top: max(0.4rem, env(safe-area-inset-top)); }
    aside header h1 { display: none; }
    #toggle-runs { display: block; min-height: 44px; padding: 0.4rem 0.75rem; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); color: var(--text); cursor: pointer; }
    #new-convo { width: auto; margin-left: auto; min-height: 44px; }
    aside:not(.runs-open) .runs, aside:not(.runs-open) .stuck-banner { display: none; }
    .runs { min-height: 0; overscroll-behavior: contain; }
    .run-item { min-height: 48px; }
    main, #detail { min-height: 0; }
    #detail { overflow-x: hidden; overscroll-behavior: contain; }
    #detail-body, .detail-head, #composer { padding-left: max(0.75rem, env(safe-area-inset-left)); padding-right: max(0.75rem, env(safe-area-inset-right)); }
    #detail-body { overflow-wrap: anywhere; padding-top: 0.65rem; }
    .detail-head { padding-top: 0.55rem; padding-bottom: 0.5rem; }
    .meta { overflow-wrap: anywhere; }
    .meta button, .meta #cancel-confirm, form.ask button, .logs-head button { min-height: 44px; }
    .bubble.user { max-width: 95%; }
    .bubble.markdown { padding: 0.75em; }
    .step { padding-left: 0.8em; margin-left: 0.2em; }
    .call summary { flex-wrap: wrap; min-height: 44px; }
    .call summary code { min-width: 0; overflow-wrap: anywhere; }
    .call summary .call-interrupt { min-height: 44px; }
    #composer { flex-shrink: 0; padding-bottom: max(0.5rem, env(safe-area-inset-bottom)); }
    #composer form textarea, form.ask textarea, #composer select { font-size: 16px; }
    #composer form textarea { max-height: 25dvh; }
    .composer-row { flex-wrap: wrap; }
    .composer-selects { flex: 1 0 100%; }
    #composer select { min-width: 0; min-height: 44px; flex: 1 1 40%; }
    #composer #new-backend { flex-basis: 100%; }
    #composer-send, #composer-stop { min-height: 44px; }
    main .empty { margin-top: 2rem; }
  }
</style>
<script src="https://cdn.jsdelivr.net/npm/marked@15.0.12/marked.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/dompurify@3.2.6/dist/purify.min.js"></script>
<script type="module">
  import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11.12.0/dist/mermaid.esm.min.mjs";
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
  window.renderMermaidBlocks = async (nodes) => {
    await mermaid.run({ nodes, suppressErrors: false });
  };
</script>
</head>
<body>
<aside>
  <header>
    <h1>obelisk-agent</h1>
    <button type="button" id="toggle-runs" aria-expanded="false" aria-controls="runs">☰ Conversations</button>
    <button type="button" id="new-convo">+ New conversation</button>
  </header>
  <a class="stuck-banner" id="stuck-banner" target="_blank" rel="noopener" hidden></a>
  <div class="runs" id="runs"></div>
</aside>
<main>
  <div id="detail" class="transcript">
    <div id="detail-body"><p class="empty">Start a new conversation below, or pick a run from the sidebar.</p></div>
  </div>
  <div id="composer">
    <div id="working" class="working-indicator" hidden><span class="dot"></span><span id="working-label">Thinking…</span></div>
    <form id="composer-form">
      <textarea id="composer-input" placeholder="Message the agent, or type $ ls to run a shell command..." rows="3"></textarea>
      <div class="composer-row">
        <div class="composer-selects" id="composer-selects">
          <select id="new-backend" title="model"></select>
          <select id="new-effort" title="reasoning effort">
            <option value="">effort: default</option>
            <option value="off">off</option>
            <option value="minimal">minimal</option>
            <option value="low">low</option>
            <option value="medium">medium</option>
            <option value="high">high</option>
            <option value="xhigh">xhigh</option>
          </select>
          <select id="new-api" title="LLM API the endpoint speaks">
            <option value="">pre-selected: default</option>
            <option value="openai-chat-completions">chat completions</option>
            <option value="openai-responses">responses</option>
            <option value="anthropic-messages">anthropic messages</option>
          </select>
        </div>
        <button type="button" id="composer-stop" hidden>Stop</button>
        <button type="submit" id="composer-send">Send</button>
      </div>
    </form>
  </div>
</main>
<script>
const OBELISK_UI_URL = "__OBELISK_UI_URL__";
const state = {
  selected: null,
  runs: [],
  detail: null,
  // Accumulated records plus the last server positions already fetched.
  transcript: null,
  lastSig: null,
  logs: null,
  logsCursor: '',
  logsOpen: false,
  syspromptOpen: false,
  pendingShell: null,
  // Whether a poll-driven update should auto-scroll the transcript to its new
  // bottom. True by default and whenever the user is scrolled near the
  // bottom already; false once they scroll up to read something (e.g. the
  // expanded system prompt), so a background poll cannot yank them back down.
  stickToBottom: true,
  // Consecutive detail polls that brought nothing new; backs off the busy poll.
  idlePolls: 0,
  pollBase: null,
};
const SIDEBAR_POLL_MS = 10000;
const DETAIL_POLL_MS = 3000;
const BUSY_DETAIL_POLL_MS = 200;
const AGENT_DETAIL_POLL_MS = 500;
// While the watch stream is live, polling is only a safety net.
const WATCHED_SIDEBAR_POLL_MS = 60000;
const WATCHED_DETAIL_POLL_MS = 15000;
// Minimum gap between change-driven run list reloads (each reads every run).
const SIDEBAR_CHANGE_GAP_MS = 10000;
let sidebarTimer = null;
let detailTimer = null;
let sidebarRequest = null;
let detailRequest = null;
let detailAbort = null;
let logsRequest = null;
let watchSource = null;
let watchKey = null;
let watchLive = false;
// A change arrived while a detail request was in flight.
let detailDirty = false;
let sidebarChangeTimer = null;
let lastSidebarAt = 0;
// Last status and max_version per run reported by the watch stream.
const watchedStatuses = new Map();

function execLink(id) {
  return OBELISK_UI_URL + '/execution/' + encodeURIComponent(id);
}

// The web UI's execution list filtered to executions whose upgrade failed.
const UPGRADE_FAILED_LINK = OBELISK_UI_URL
  + '/execution/list?show_derived=true&show_webhooks=true&upgrade=upgrade_failed';

function esc(s) {
  return String(s)
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

// The HTML parser silently drops a single newline immediately after a <pre>
// start tag, so command output or a script that begins with a blank line loses
// its first line. Emit one guard newline (built without a literal newline, which
// the SHELL_HTML template literal would turn into a raw line break) for the
// parser to eat, leaving the content's own leading newline intact.
const PRE_LF = String.fromCharCode(10);
function preBlock(text, cls) {
  const open = cls ? '<pre class="' + cls + '">' : '<pre>';
  return open + PRE_LF + esc(text) + '</pre>';
}

function ago(iso) {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return s + 's ago';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
}

function readSelectedFromUrl() {
  const m = window.location.search.match(/[?&]run=([^&]+)/);
  state.selected = m ? decodeURIComponent(m[1]) : null;
}

function setSelected(id) {
  setRunsOpen(false);
  if (id !== state.selected && detailAbort) detailAbort.abort();
  state.selected = id;
  state.detail = null;
  state.transcript = null;
  state.lastSig = null;
  state.logs = null;
  state.logsCursor = '';
  state.logsOpen = false;
  state.syspromptOpen = false;
  state.pendingShell = null;
  state.stickToBottom = true;
  state.idlePolls = 0;
  detailDirty = false;
  clearTimeout(detailTimer);
  const u = new URL(window.location.href);
  if (id) u.searchParams.set('run', id); else u.searchParams.delete('run');
  window.history.replaceState({}, '', u.toString());
  renderSidebar();
  refreshDetail();
}

function scheduleSidebarRefresh() {
  clearTimeout(sidebarTimer);
  if (document.hidden) return;
  sidebarTimer = setTimeout(refreshSidebar, watchLive ? WATCHED_SIDEBAR_POLL_MS : SIDEBAR_POLL_MS);
}

function requestSidebarRefresh() {
  if (sidebarChangeTimer) return;
  const wait = Math.max(0, lastSidebarAt + SIDEBAR_CHANGE_GAP_MS - Date.now());
  sidebarChangeTimer = setTimeout(() => {
    sidebarChangeTimer = null;
    refreshSidebar();
  }, wait);
}

function requestDetailRefresh() {
  if (detailRequest && detailRequest.id === state.selected) {
    detailDirty = true;
    return;
  }
  refreshDetail();
}

function closeWatch() {
  watchSource?.close();
  watchSource = null;
  watchLive = false;
}

// One change stream per tab covers the open run and the unfinished listed
// runs, so the tab stays within the browser's per-origin connection limit.
// It reopens only when that set changes; after an end event or a failed connect the
// timers keep polling at their regular cadence.
function ensureWatch() {
  if (typeof EventSource === 'undefined') return;
  const run = state.selected && runPhase(state.detail?.status) !== 'terminal' ? state.selected : '';
  const ids = state.runs.filter((r) => r.status !== 'finished' && r.id !== run).map((r) => r.id).slice(0, 199);
  const key = document.hidden || (!run && ids.length === 0) ? '' : run + '|' + ids.join(',');
  if (key === watchKey) return;
  closeWatch();
  watchKey = key;
  if (!key) return;
  const query = new URLSearchParams();
  if (run) query.set('run', run);
  if (ids.length) query.set('ids', ids.join(','));
  const source = new EventSource('/api/watch?' + query.toString());
  watchSource = source;
  source.addEventListener('open', () => {
    if (watchSource !== source) return;
    watchLive = true;
    scheduleSidebarRefresh();
    if (!detailRequest) scheduleDetailRefresh();
  });
  source.addEventListener('error', () => {
    if (watchSource !== source || !watchLive) return;
    watchLive = false;
    scheduleSidebarRefresh();
    if (!detailRequest) scheduleDetailRefresh();
  });
  source.addEventListener('statuses', (ev) => {
    if (watchSource === source) onWatchStatuses(JSON.parse(ev.data));
  });
  source.addEventListener('end', () => {
    source.close();
    if (watchSource !== source) return;
    watchSource = null;
    watchLive = false;
    scheduleSidebarRefresh();
    if (!detailRequest) scheduleDetailRefresh();
  });
}

function onWatchStatuses(items) {
  let sidebarChanged = false;
  for (const item of items) {
    if (item.id === state.selected) requestDetailRefresh();
    const sig = item.status + ':' + item.max_version;
    const previous = watchedStatuses.get(item.id);
    const listed = state.runs.find((r) => r.id === item.id);
    if (previous !== undefined ? previous !== sig : (listed && listed.status !== item.status)) sidebarChanged = true;
    watchedStatuses.set(item.id, sig);
  }
  if (sidebarChanged) requestSidebarRefresh();
}

function refreshSidebar() {
  if (sidebarRequest) return sidebarRequest;
  clearTimeout(sidebarTimer);
  lastSidebarAt = Date.now();
  sidebarRequest = (async () => {
    try {
      const r = await fetch('/api/runs', { headers: { accept: 'application/json' } });
      if (!r.ok) return;
      const data = await r.json();
      state.runs = data.runs || [];
      renderStuckBanner(data.upgrade_failed);
      renderSidebar();
      ensureWatch();
    } catch (_) {
    } finally {
      sidebarRequest = null;
      scheduleSidebarRefresh();
    }
  })();
  return sidebarRequest;
}

// Stuck executions include webhooks and children that are not sessions, so the
// count comes from the server rather than from the listed runs.
function renderStuckBanner(info) {
  const banner = document.getElementById('stuck-banner');
  const count = info?.count || 0;
  banner.hidden = count === 0;
  if (count === 0) return;
  banner.href = UPGRADE_FAILED_LINK;
  banner.title = 'Replaying these executions on the active deployment failed (a non-deterministic change). They resume once a compatible deployment is active.';
  banner.textContent = (info.more ? count + '+' : count)
    + (count === 1 ? ' execution is' : ' executions are') + ' stuck after an upgrade';
}

function renderSidebar() {
  const box = document.getElementById('runs');
  if (state.runs.length === 0) {
    box.innerHTML = '<p style="padding: 1rem; color: var(--muted)">No runs yet.</p>';
    return;
  }
  box.innerHTML = state.runs.map((r) => {
    // label/cls arrive precomputed from the shared session-state projection
    // (webhook/lib/runs.js + shared/session-state.js).
    const label = r.label || r.status;
    const cls = r.cls || '';
    const child = r.parent_id ? ' child' : '';
    const title = (child ? '+ ' : '') + esc(r.name || r.id);
    return '<a class="run-item' + child + (r.id === state.selected ? ' active' : '') + '" href="?run=' + encodeURIComponent(r.id) + '" data-id="' + esc(r.id) + '">'
      + '<div class="run-prompt">' + title + '</div>'
      + '<div class="run-meta"><span class="status ' + esc(cls) + '">' + esc(label) + '</span><span class="ago">' + esc(ago(r.created_at)) + '</span></div>'
      + '</a>';
  }).join('');
  for (const a of box.querySelectorAll('.run-item')) {
    a.addEventListener('click', (ev) => { ev.preventDefault(); setSelected(a.dataset.id); });
  }
}

function scheduleDetailRefresh() {
  clearTimeout(detailTimer);
  if (document.hidden || !state.selected || runPhase(state.detail?.status) === 'terminal') return;
  if (watchLive && watchKey?.startsWith(state.selected + '|')) {
    detailTimer = setTimeout(refreshDetail, WATCHED_DETAIL_POLL_MS);
    return;
  }
  const base = shellIsWorking(state.detail)
    ? BUSY_DETAIL_POLL_MS
    : (agentIsWorking(state.detail) ? AGENT_DETAIL_POLL_MS : DETAIL_POLL_MS);
  if (base !== state.pollBase) state.idlePolls = 0;
  state.pollBase = base;
  const delay = Math.min(base * 2 ** Math.min(state.idlePolls, 4), DETAIL_POLL_MS);
  detailTimer = setTimeout(refreshDetail, delay);
}

function refreshDetail() {
  const main = document.getElementById('detail');
  if (!state.selected) {
    main.innerHTML = '<div id="detail-body"><p class="empty">Start a new conversation below, or pick a run from the sidebar.</p></div>';
    state.detail = null;
    renderComposer();
    return Promise.resolve();
  }
  const selected = state.selected;
  if (detailRequest) {
    if (detailRequest.id === selected) return detailRequest.promise;
    detailAbort?.abort();
  }
  clearTimeout(detailTimer);
  const controller = new AbortController();
  detailAbort = controller;
  const promise = (async () => {
    try {
      const query = new URLSearchParams();
      if (state.transcript?.workflow_id) {
        query.set('workflow_id', state.transcript.workflow_id);
        query.set('event_cursor', String(state.transcript.event_cursor || 0));
      }
      const suffix = query.toString() ? '?' + query.toString() : '';
      const r = await fetch('/api/runs/' + encodeURIComponent(selected) + suffix, {
        headers: { accept: 'application/json' },
        signal: controller.signal,
      });
      if (selected !== state.selected) return;
      if (!r.ok) {
        main.innerHTML = '<div id="detail-body"><div class="err-box">Failed to load run: HTTP ' + r.status + '</div></div>';
        return;
      }
      const detail = await r.json();
      const contentChanged = mergeTranscript(detail.transcript);
      state.idlePolls = contentChanged ? 0 : state.idlePolls + 1;
      const started = state.transcript?.session_started;
      if (started) {
        detail.prompt = started.prompt || null;
        detail.backend = started.backend || null;
        detail.effort = started.effort || null;
        detail.api = started.api || null;
        detail.system_prompt = started.system_prompt || null;
        detail.session_started_at = started.created_at || null;
      }
      detail.pending_asks = state.transcript?.pending_asks || [];
      detail.input_offer = state.transcript?.input_offer || null;
      detail.agent_working = state.transcript?.agent_working === true;
      detail.turns = buildCachedTurns(detail.created_at, detail.prompt);
      delete detail.transcript;
      if (state.pendingShell && detail.turns.some((turn) =>
        turn.source === 'shell' && turn.id === state.pendingShell.id
          && turn.calls?.[0] && 'ok' in turn.calls[0])) {
        state.pendingShell = null;
      }
      state.detail = detail;
      if (selected === state.selected) {
        renderDetail(contentChanged);
        if (state.logsOpen) refreshLogs();
        ensureWatch();
      }
    } catch (e) {
      if (e.name !== 'AbortError' && selected === state.selected) {
        main.innerHTML = '<div id="detail-body"><div class="err-box">' + esc(String(e)) + '</div></div>';
      }
    } finally {
      if (detailRequest?.promise === promise) {
        detailRequest = null;
        detailAbort = null;
        if (detailDirty) {
          detailDirty = false;
          refreshDetail();
        } else {
          scheduleDetailRefresh();
        }
      }
    }
  })();
  detailRequest = { id: selected, promise };
  return promise;
}

function mergeTranscript(delta) {
  if (!delta) return false;
  const reset = delta.reset || !state.transcript
    || state.transcript.workflow_id !== delta.workflow_id;
  if (reset) {
    state.transcript = {
      workflow_id: delta.workflow_id || '',
      replies: [],
      user_messages: [],
      shell_events: [],
      turn_starts: [],
      sent_results: [],
      shell_starts: [],
      human_input_events: [],
      pending_asks: [],
      session_started: null,
      input_offer: null,
      agent_working: false,
      event_cursor: 0,
    };
  }
  const contentChanged = reset
    || (delta.replies || []).length > 0
    || (delta.user_messages || []).length > 0
    || (delta.shell_events || []).length > 0
    || (delta.turn_starts || []).length > 0
    || (delta.sent_results || []).length > 0
    || (delta.shell_starts || []).length > 0
    || (delta.human_input_events || []).length > 0
    || (Object.prototype.hasOwnProperty.call(delta, 'session_started')
      && delta.session_started !== null)
    || (Object.prototype.hasOwnProperty.call(delta, 'input_offer')
      && delta.input_offer?.id !== state.transcript.input_offer?.id)
    || (Object.prototype.hasOwnProperty.call(delta, 'agent_working')
      && delta.agent_working !== state.transcript.agent_working);
  state.transcript.replies.push(...(delta.replies || []));
  mergeUserMessages(state.transcript.user_messages, delta.user_messages || []);
  mergeShellEvents(state.transcript.shell_events, delta.shell_events || []);
  mergeTurnStarts(state.transcript.turn_starts, delta.turn_starts || []);
  mergeToolResults(state.transcript.sent_results, delta.sent_results || []);
  mergeShellStarts(state.transcript.shell_starts, delta.shell_starts || []);
  mergeHumanInputEvents(state.transcript.pending_asks, delta.human_input_events || []);
  mergeShellEvents(state.transcript.human_input_events, delta.human_input_events || []);
  if (delta.session_started) state.transcript.session_started = delta.session_started;
  if (Object.prototype.hasOwnProperty.call(delta, 'input_offer')) {
    state.transcript.input_offer = delta.input_offer || null;
  }
  if (Object.prototype.hasOwnProperty.call(delta, 'agent_working')) {
    state.transcript.agent_working = delta.agent_working === true;
  }
  state.transcript.event_cursor = delta.event_cursor || state.transcript.event_cursor;
  return contentChanged;
}

function mergeHumanInputEvents(target, incoming) {
  for (const event of incoming) {
    if (!event?.id) continue;
    const index = target.findIndex((ask) => ask?.id === event.id);
    if (event.kind === 'resolved') {
      if (index !== -1) target.splice(index, 1);
    } else if (event.kind === 'requested') {
      const ask = { id: event.id, question: event.question || '', turn_index: event.turn_index };
      if (index === -1) target.push(ask);
      else target[index] = ask;
    }
  }
}

function mergeUserMessages(target, incoming) {
  for (const message of incoming) {
    if (!message) continue;
    const existing = message.id
      ? target.find((item) => item?.id === message.id)
      : null;
    if (existing) Object.assign(existing, message);
    else target.push(message);
  }
}

function mergeShellEvents(target, incoming) {
  const keys = new Set(target.map((event) =>
    event && event.id && event.kind ? event.kind + ':' + event.id : '').filter(Boolean));
  for (const event of incoming) {
    if (!event) continue;
    const key = event.id && event.kind ? event.kind + ':' + event.id : '';
    if (key && keys.has(key)) {
      const existing = target.find((item) => item?.kind === event.kind && item?.id === event.id);
      if (existing) Object.assign(existing, event);
      continue;
    }
    if (key) keys.add(key);
    target.push(event);
  }
}

function mergeShellStarts(target, incoming) {
  const byId = new Set(target.map((item) => item?.id).filter(Boolean));
  for (const item of incoming) {
    if (!item || !item.id || byId.has(item.id)) continue;
    byId.add(item.id);
    target.push(item);
  }
}

function mergeTurnStarts(target, incoming) {
  const byId = new Set(target.map((item) => item?.id).filter(Boolean));
  for (const item of incoming) {
    if (!item || (item.id && byId.has(item.id))) continue;
    if (item.id) byId.add(item.id);
    target.push(item);
  }
}

// A result's identity is (turn, step, id): the tool-call id alone restarts at
// call_0 every step, so it collides across steps within a turn; the step index
// the workflow stamps on each event makes it unique.
function toolResultKey(item) {
  if (!item) return '';
  return String(item.turn_index) + ' ' + String(item.step) + ' ' + String(item.id || '');
}

function mergeToolResults(target, incoming) {
  const seen = new Set(target.map(toolResultKey).filter(Boolean));
  for (const item of incoming) {
    if (!item) continue;
    const key = toolResultKey(item);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    target.push(item);
  }
}

function buildCachedTurns(initialPromptAt, initialPrompt) {
  const cached = state.transcript;
  if (!cached) return [];
  const turns = [];
  const startsById = new Map(
    (cached.turn_starts || []).filter((start) => start?.id).map((start) => [start.id, start]),
  );
  const startsByTurn = new Map();
  const rememberTurnStart = (turnIndex, createdAt) => {
    if (!Number.isInteger(turnIndex) || !createdAt) return;
    const current = startsByTurn.get(turnIndex);
    if (!current || createdAt < current) startsByTurn.set(turnIndex, createdAt);
  };
  if (typeof initialPrompt === 'string' && initialPrompt.trim()) {
    rememberTurnStart(0, initialPromptAt);
  }
  for (const message of cached.user_messages || []) {
    rememberTurnStart(message?.turn_index, startsById.get(message?.id)?.created_at);
  }
  for (const event of cached.shell_events || []) {
    rememberTurnStart(event?.turn_index, startsById.get(event?.id)?.created_at);
  }
  const wholeTurnLatency = (item) => item?.turn_complete === true
    ? elapsedTimestampMilliseconds(startsByTurn.get(item.turn_index), item.created_at)
    : null;
  // Pair each result to its call by (turn, step, id): step scopes it to the
  // producing step (ids restart across steps), id disambiguates parallel calls
  // within that step. Order-independent, so it holds mid-stream and for
  // out-of-order parallel completions.
  const resultsByKey = new Map(
    (cached.sent_results || []).filter(Boolean).map((r) => [toolResultKey(r), r]),
  );
  const interruptOffersById = new Map(
    (cached.shell_starts || []).filter((start) => start?.id && start.offer_id)
      .map((start) => [start.id, start.offer_id]),
  );
  for (const item of cached.replies) {
    const reply = item && item.reply;
    if (!reply || typeof reply !== 'object') continue;
    const llmLatency = item.duration_milliseconds;
    const responseText = reply.response;
    const blocks = splitCachedMermaid(
      typeof responseText === 'string' ? responseText : item.narration,
      typeof responseText === 'string' ? 'markdown' : 'thinking',
    );
    if (typeof responseText === 'string') {
      turns.push({
        kind: 'assistant_response',
        text: responseText,
        blocks,
        llm_latency_ms: llmLatency,
        total_latency_ms: wholeTurnLatency(item),
        created_at: item.created_at,
        turn_index: item.turn_index,
        turn_complete: item.turn_complete === true,
      });
    } else if (typeof reply.error === 'string') {
      turns.push({
        kind: 'error',
        text: reply.error,
        blocks,
        llm_latency_ms: llmLatency,
        total_latency_ms: wholeTurnLatency(item),
        created_at: item.created_at,
        turn_index: item.turn_index,
        turn_complete: item.turn_complete === true,
      });
    } else if (Array.isArray(reply.tool_calls)) {
      const calls = reply.tool_calls.map((call) => {
        const sent = resultsByKey.get(
          toolResultKey({ turn_index: item.turn_index, step: item.step, id: call?.id }),
        ) || null;
        const rendered = {
          id: call?.id || '',
          name: call?.name,
          args: call?.args || {},
        };
        const interruptOffer = call?.id ? interruptOffersById.get(call.id) : null;
        if (interruptOffer) rendered.offer_id = interruptOffer;
        const result = sent;
        rendered.latency_ms = sent?.duration_milliseconds;
        if (result && 'ok' in result) rendered.ok = result.ok;
        else if (result && 'err' in result) rendered.err = result.err;
        return rendered;
      });
      turns.push({
        kind: 'tool_calls',
        calls,
        blocks,
        llm_latency_ms: llmLatency,
        total_latency_ms: wholeTurnLatency(item),
        created_at: item.created_at,
        turn_index: item.turn_index,
        turn_complete: item.turn_complete === true,
      });
    }
  }
  // Shell commands are positioned like prompts (see below), so they are kept
  // out of the step timeline here and merged in by sent time afterwards.
  const shellInputs = [];
  // The optimistic shell command and durable shell output merge by input id.
  const shellTurns = new Map();
  for (const event of cached.shell_events || []) {
    if (!event || typeof event.kind !== 'string') continue;
    let turn = event.id ? shellTurns.get(event.id) : null;
    if (!turn) {
      turn = {
        kind: 'tool_calls',
        source: 'shell',
        id: event.id || '',
        calls: [{
          id: event.id || '',
          name: 'bash',
          open: true,
          args: {
            script: event.script || '',
            ...(event.stdin ? { stdin: event.stdin } : {}),
          },
        }],
        blocks: [],
        created_at: startsById.get(event.id)?.created_at || event.created_at,
        turn_index: event.turn_index,
      };
      if (event.id) shellTurns.set(event.id, turn);
      shellInputs.push(turn);
    }
    const call = turn.calls[0];
    const interruptOffer = event.id ? interruptOffersById.get(event.id) : null;
    if (interruptOffer) call.offer_id = interruptOffer;
    if (event.kind === 'shell_command') {
      call.args.script = event.script || call.args.script;
      if (event.stdin) call.args.stdin = event.stdin;
      turn.created_at = startsById.get(event.id)?.created_at || event.created_at || turn.created_at;
      turn.turn_index = event.turn_index ?? turn.turn_index;
    } else if (event.kind === 'shell_output') {
      call.args.script = event.script || call.args.script;
      call.ok = event.result || {};
      turn.output_created_at = event.created_at;
      turn.turn_index = event.turn_index ?? turn.turn_index;
      turn.turn_complete = event.turn_complete === true;
    }
    call.latency_ms = event.duration_milliseconds;
    turn.total_latency_ms = turn.turn_complete
      ? elapsedTimestampMilliseconds(startsById.get(event.id)?.created_at, event.created_at)
      : null;
  }
  // Prompts and shell commands render where the model actually consumed them,
  // not where they were typed: an input injected while an LLM call was in
  // flight only reaches the request snapshotted for the following call, so it
  // belongs right before the first step that started after the input was sent
  // (start = created_at minus its duration). A shell command's turn carries
  // its computed start time already. Steps and shell outputs arrive in stream
  // order, which is the consumption order, so no re-sort by timestamp.
  const userMessageTurn = (msg) => ({
    kind: 'user_message',
    id: msg.id || '',
    text: msg.text,
    sender: msg.sender || null,
    created_at: startsById.get(msg.id)?.created_at || msg.created_at,
    turn_index: msg.turn_index,
  });
  const pending = [];
  for (const event of cached.human_input_events || []) {
    const requested = event.kind === 'requested';
    const text = requested ? event.question : event.answer;
    if (typeof text === 'string') {
      pending.push({
        sent: Date.parse(event.created_at || ''),
        turn: {
          kind: requested ? 'question' : 'answer',
          id: event.id,
          text,
          created_at: event.created_at,
          turn_index: event.turn_index,
        },
      });
    }
  }
  for (const msg of cached.user_messages || []) {
    if (!msg || typeof msg.text !== 'string') continue;
    const sent = Date.parse(startsById.get(msg.id)?.created_at || msg.created_at || '');
    pending.push({ sent, turn: userMessageTurn(msg) });
  }
  for (const turn of shellInputs) {
    // Prefer the recorded start (output time minus run duration); an optimistic
    // command that has no output yet carries its send time in created_at.
    const latency = Math.max(0, (turn.calls?.[0] || {}).latency_ms || 0);
    const endedAt = Date.parse(turn.output_created_at || turn.created_at || '');
    const sent = Number.isFinite(endedAt)
      ? endedAt - latency
      : Date.parse(turn.created_at || '');
    pending.push({ sent, turn });
  }
  pending.sort((a, b) => (Number.isFinite(a.sent) ? a.sent : Infinity)
    - (Number.isFinite(b.sent) ? b.sent : Infinity));
  const itemStartMs = (item) => {
    const at = Date.parse(item?.created_at || '');
    if (!Number.isFinite(at)) return null;
    return at - Math.max(0, item.llm_latency_ms || 0);
  };
  const ordered = [];
  let next = 0;
  const flushBefore = (startMs) => {
    while (next < pending.length) {
      const sentAt = pending[next].sent;
      // Equal millisecond values can mean the prompt arrived just before the snapshot.
      if (!Number.isFinite(sentAt) || startMs === null || !(startMs >= sentAt)) break;
      ordered.push(pending[next].turn);
      next += 1;
    }
  };
  for (const item of turns) {
    flushBefore(itemStartMs(item));
    ordered.push(item);
  }
  // Inputs trailing the last step (idle session, or a command still running)
  // keep their places at the end of the transcript.
  for (; next < pending.length; next += 1) ordered.push(pending[next].turn);
  ordered.forEach((item, i) => { item.sequence = i; });
  return ordered;
}

function elapsedTimestampMilliseconds(start, end) {
  const startMs = Date.parse(start || '');
  const endMs = Date.parse(end || '');
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  return Math.max(0, endMs - startMs);
}

function splitCachedMermaid(text, proseKind) {
  const source = String(text || '').replace(
    /\`\`\`markdown\\s*\\n([\\s\\S]*?)\\nmermaid\\s*\\n([\\s\\S]*?)\`\`\`/gi,
    (_, prose, diagram) => prose.trim() + '\\n\\n\`\`\`mermaid\\n' + diagram.trim() + '\\n\`\`\`',
  );
  const blocks = [];
  const pattern = /\`\`\`mermaid\\s*\\n([\\s\\S]*?)\`\`\`/gi;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    const prose = source.slice(cursor, match.index).trim();
    if (prose) blocks.push({ kind: proseKind, content: prose });
    const diagram = match[1].trim();
    if (diagram) blocks.push({ kind: 'mermaid', content: diagram });
    cursor = pattern.lastIndex;
  }
  const tail = source.slice(cursor).trim();
  if (tail) blocks.push({ kind: proseKind, content: tail });
  return blocks;
}

function renderDetail(forceScroll = false) {
  const d = state.detail;
  if (!d) return;
  const main = document.getElementById('detail');
  // A poll-driven update (forceScroll from contentChanged) only follows the
  // transcript down if the user hasn't scrolled away from the bottom; an
  // explicit user action still scrolls unconditionally via its own direct
  // scrollTranscriptToBottom() call after renderDetail(true) returns.
  const stick = forceScroll && state.stickToBottom;

  // The composer (new-prompt / steer box) + working indicator live outside the
  // transcript and reflect the live status every poll, even when the transcript
  // itself is unchanged.
  renderComposer();

  // Skip rendering when nothing changed - otherwise the 2 s poll trashes any
  // <details> the user opened.
  const sig = JSON.stringify({
    id: d.id, status: d.status, result_kind: d.result_kind, join_name: d.join_name,
    name: d.name,
    prompt: d.prompt, backend: d.backend, effort: d.effort, api: d.api, system_prompt: d.system_prompt,
    session_started_at: d.session_started_at,
    turns: d.turns, final_result: d.final_result,
    pending_asks: d.pending_asks,
    input_offer: d.input_offer,
    agent_working: d.agent_working,
    upgrade_failed: d.upgrade_failed,
  });
  if (sig === state.lastSig) {
    if (stick) {
      scrollTranscriptToBottom();
      focusComposer();
    }
    return;
  }

  // Capture which call cards are currently open, and the logs pane's and call
  // outputs' scroll positions, so we can restore them across the rebuild below.
  const openKeys = new Set();
  for (const el of main.querySelectorAll('details.call[open]')) {
    if (el.dataset.key) openKeys.add(el.dataset.key);
  }
  const savedLogsScroll = captureLogsScroll();
  const savedCallScroll = captureCallScroll(main);

  state.lastSig = sig;

  const phase = runPhase(d.status);
  const label = d.label || d.status;
  const statusCls = d.cls || '';
  let turnsHtml;
  if (d.turns.length > 0) {
    turnsHtml = groupTurns(d.turns).map((g, i) => renderTurnGroup(g, i)).join('');
  } else if (phase === 'terminal') {
    turnsHtml = '<p style="color: var(--muted)">No messages were recorded.</p>';
  } else if (d.input_offer) {
    turnsHtml = '<p style="color: var(--muted)">Session ready. Explore with shell or prompt the agent below.</p>';
  } else {
    turnsHtml = '<p style="color: var(--muted)">Preparing the session filesystem...</p>';
  }

  const asksHtml = (d.pending_asks && d.pending_asks.length) ? d.pending_asks.map((a) =>
    '<form class="ask" data-child="' + esc(a.id) + '">'
    + renderedMarkdownHtml('ask-question', a.question || '(no question)')
    + '<textarea name="answer" required></textarea>'
    + '<button type="submit">Answer</button>'
    + '</form>'
  ).join('') : '';

  const finalHtml = renderFinal(d);
  const stuckHtml = d.upgrade_failed
    ? '<div class="stuck-notice">This run is stuck: replaying it on the active deployment failed, '
      + 'meaning a deployed change is not deterministic for its history. It resumes once a compatible '
      + 'deployment is active. <a href="' + esc(execLink(d.id)) + '" target="_blank" rel="noopener">Details in the web UI</a></div>'
    : '';
  const pauseBtn = phase === 'active'
    ? ' &middot; <button type="button" id="pause-btn">pause</button>'
    : (phase === 'paused' ? ' &middot; <button type="button" id="unpause-btn">unpause</button>' : '');
  const cancelBtn = phase === 'terminal'
    ? ''
    : ' &middot; <button type="button" id="cancel-btn">cancel</button>';

  // The header sticks below the top edge of the scroll pane. The execution id
  // links to the web UI; it is shown here only when the title above is a name,
  // so an unnamed session does not print the id twice.
  const execIdHtml = d.name ? '<code>' + esc(d.id) + '</code>' : 'web UI';
  const creationLatency = elapsedTimestampMilliseconds(d.created_at, d.session_started_at);
  const creationTimingHtml = creationLatency === null ? ''
    : '<div class="turn session-creation"><div class="turn-header"><span>Session creation</span>'
      + latencyHtml(creationLatency, 'session creation latency', 'in ') + '</div></div>';
  main.innerHTML = ''
    + '<div class="detail-head">'
    + '<h2>' + esc(d.name || d.id) + '</h2>'
    + '<div class="meta">'
    +   '<a href="' + esc(execLink(d.id)) + '" target="_blank" rel="noopener" title="open in obelisk web UI">' + execIdHtml + '</a>'
    +   ' &middot; <span class="status ' + esc(statusCls) + '">' + esc(label) + '</span>'
    +   ' &middot; ' + esc(ago(d.created_at))
    +   (d.backend ? ' &middot; <code>' + esc(d.backend) + '</code>' : '')
    +   (d.effort ? ' &middot; <code>effort: ' + esc(d.effort) + '</code>' : '')
    +   (d.api ? ' &middot; <code>api: ' + esc(d.api) + '</code>' : '')
    +   (d.system_prompt ? ' &middot; <button type="button" id="sysprompt-toggle">system prompt</button>' : '')
    +   ' &middot; <button type="button" id="logs-toggle">logs</button>'
    +   pauseBtn
    +   cancelBtn
    + '</div>'
    + '</div>'
    + '<div id="detail-body">'
    + stuckHtml
    + '<div id="sysprompt-slot">' + renderSysprompt() + '</div>'
    + '<div id="logs-slot">' + renderLogs() + '</div>'
    + (d.prompt ? '<div class="bubble user"><div class="label">prompt</div>' + preBlock(d.prompt) + '</div>' : '')
    + creationTimingHtml
    + turnsHtml
    + finalHtml
    + asksHtml
    + '</div>';

  restoreLogsScroll(savedLogsScroll);

  hydrateDisplayBlocks(main, 0, stick);

  for (const el of main.querySelectorAll('details.call')) {
    if (el.dataset.key && openKeys.has(el.dataset.key)) el.open = true;
  }
  restoreCallScroll(main, savedCallScroll);

  for (const f of main.querySelectorAll('form.ask')) {
    f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      submitAnswer(f.dataset.child, f.querySelector('textarea').value);
    });
    f.querySelector('textarea').addEventListener('keydown', (ev) => {
      if (!ev.isComposing && !isTouchPhone() && ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        f.requestSubmit();
      }
    });
  }

  for (const btn of main.querySelectorAll('.call-interrupt')) {
    btn.addEventListener('click', () => {
      interruptScript(state.selected, btn.dataset.offer, btn);
    });
  }

  main.querySelector('#logs-toggle')?.addEventListener('click', toggleLogs);
  main.querySelector('#sysprompt-toggle')?.addEventListener('click', toggleSysprompt);
  main.querySelector('#pause-btn')?.addEventListener('click', () => setPaused(state.selected, false));
  main.querySelector('#unpause-btn')?.addEventListener('click', () => setPaused(state.selected, true));
  main.querySelector('#cancel-btn')?.addEventListener('click', (ev) => {
    // Two-step inline confirm: swap "cancel" for a "confirm cancel" link in place.
    const link = document.createElement('a');
    link.id = 'cancel-confirm';
    link.href = '#';
    link.textContent = 'confirm cancel';
    link.title = 'The agent stops and the run cannot be resumed';
    link.addEventListener('click', (e) => { e.preventDefault(); cancelRun(state.selected); });
    ev.currentTarget.replaceWith(link);
  });
  if (stick) {
    scrollTranscriptToBottom();
    focusComposer();
  }
}

// Status -> control phase. Active runs can expose the live "send to agent" box.
function runPhase(status) {
  if (status === 'finished' || /^permanently/.test(status)) return 'terminal';
  if (status === 'paused') return 'paused';
  return 'active';
}

// The persistent composer at the bottom of the right pane is context-sensitive:
//   - no run            -> "new": create a run (model+effort pickers).
//   - terminal run      -> "closed": a finished workflow cannot take messages.
//   - active/paused run -> "say": steer/reply to the running agent.
// A pending ask gate owns its own inline input, so the composer defers.
function hasHumanGate(d) {
  return Boolean(d && d.pending_asks && d.pending_asks.length);
}
function shellIsWorking(d) {
  if (!d || runPhase(d.status) !== 'active') return false;
  if (state.pendingShell && state.pendingShell.runId === state.selected) return true;
  const pending = new Set();
  for (const turn of d?.turns || []) {
    if (turn.source === 'shell' && turn.id && turn.calls?.[0] && !('ok' in turn.calls[0])) {
      pending.add(turn.id);
    }
    if (turn.kind === 'tool_calls' && (turn.calls || []).some((call) =>
      call?.name === 'bash' && !('ok' in call) && !('err' in call))) return true;
  }
  return pending.size > 0;
}
// The offer id of whichever bash script is currently running (a composer or
// opening dollar-prefixed shell command, or a model-driven tool call), or
// null when none is. Mirrors shellIsWorking's pending-detection so the
// composer's Stop button can arm that script's own interrupt offer alongside
// the turn-level one.
function runningScriptOfferId(d) {
  if (!d || runPhase(d.status) !== 'active') return null;
  for (const turn of d.turns || []) {
    if (turn.source === 'shell' && turn.calls?.[0] && !('ok' in turn.calls[0]) && turn.calls[0].offer_id) {
      return turn.calls[0].offer_id;
    }
    if (turn.kind === 'tool_calls') {
      const call = (turn.calls || []).find((c) =>
        c?.name === 'bash' && !('ok' in c) && !('err' in c) && c.offer_id);
      if (call) return call.offer_id;
    }
  }
  return null;
}
function agentIsWorking(d) {
  if (!d || runPhase(d.status) !== 'active' || hasHumanGate(d)) return false;
  if (d.agent_working) return true;
  const started = new Set(d.prompt ? [0] : []);
  const completed = new Set();
  for (const turn of d.turns || []) {
    if (turn.kind === 'user_message' && Number.isInteger(turn.turn_index)) {
      started.add(turn.turn_index);
    }
    if (turn.turn_complete && Number.isInteger(turn.turn_index)) completed.add(turn.turn_index);
  }
  return [...started].some((turnIndex) => !completed.has(turnIndex));
}
function composerMode() {
  const d = state.detail;
  if (!state.selected || !d) return 'new';
  if (runPhase(d.status) === 'terminal') return 'closed';
  return 'say';
}
// Echo the server-projected state chip so the indicator and sidebar agree.
function workingLabel(d, shellWorking) {
  const label = d?.cls === 'working' && d.label ? d.label : (shellWorking ? 'working' : 'thinking');
  return label.charAt(0).toUpperCase() + label.slice(1) + '…';
}
function renderComposer() {
  const d = state.detail;
  const mode = composerMode();
  const gate = hasHumanGate(d);
  const shellWorking = shellIsWorking(d);
  const agentWorking = agentIsWorking(d);
  const sessionReady = mode !== 'say' || Boolean(d?.input_offer);
  const input = document.getElementById('composer-input');
  const send = document.getElementById('composer-send');
  const stop = document.getElementById('composer-stop');
  const selects = document.getElementById('composer-selects');
  const workingEl = document.getElementById('working');
  if (!input) return;
  const wasDisabled = input.disabled;

  workingEl.hidden = !shellWorking && !agentWorking;
  document.getElementById('working-label').textContent = workingLabel(d, shellWorking);
  selects.style.display = mode === 'new' ? 'flex' : 'none';
  // The stop control only makes sense mid-turn: it races the composer's own
  // outstanding input offer against the in-flight LLM call, so it needs the
  // same offer send/shell already depend on.
  stop.hidden = !(mode === 'say' && agentWorking);
  if (mode === 'closed') {
    input.placeholder = 'This session has ended; use + New conversation to start another.';
    input.disabled = true;
    send.disabled = true;
    stop.disabled = true;
  } else if (gate) {
    // A pending ask owns its own inline input; the composer just gets out of the way.
    input.placeholder = 'Respond to the request above...';
    input.disabled = true;
    send.disabled = true;
    stop.disabled = true;
  } else if (!sessionReady) {
    // No offer to submit against yet (session still starting, or the previous
    // turn hasn't been rearmed). Keep the textarea open so the user can keep
    // typing/queue their next message; only submitting is blocked.
    input.placeholder = 'Preparing the session...';
    input.disabled = false;
    send.disabled = true;
    stop.disabled = false;
  } else {
    input.disabled = false;
    send.disabled = false;
    stop.disabled = false;
    input.placeholder = 'Message the agent, or type $ ls to run a shell command...';
  }
  if (wasDisabled && !input.disabled) setTimeout(focusComposer, 0);
}

function scrollTranscriptToBottom() {
  const main = document.getElementById('detail');
  if (!main) return;
  const scroll = () => { main.scrollTop = main.scrollHeight; };
  requestAnimationFrame(() => {
    scroll();
    requestAnimationFrame(scroll);
  });
  setTimeout(scroll, 75);
  setTimeout(scroll, 300);
  setTimeout(scroll, 1000);
}

// True once el is scrolled within threshold px of its own bottom (or has
// no overflow at all). Missing scroll metrics (e.g. the test harness' DOM
// stub) resolve to false rather than throwing.
function isNearBottom(el, threshold = 48) {
  if (!el) return true;
  const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
  return Number.isFinite(gap) && gap <= threshold;
}

// The logs <pre> is recreated (fresh scrollTop 0) every time #logs-slot
// is re-rendered, either by its own refresh or by a transcript poll rebuilding
// the whole detail pane. Capture/restore keeps it tailing new entries when the
// user was already at the bottom, and otherwise keeps them where they were.
function captureLogsScroll() {
  const pre = document.getElementById('logs-slot')?.querySelector('pre');
  if (!pre) return null;
  return { scrollTop: pre.scrollTop, atBottom: isNearBottom(pre, 24) };
}
function restoreLogsScroll(saved) {
  if (!saved) return;
  const pre = document.getElementById('logs-slot')?.querySelector('pre');
  if (!pre) return;
  pre.scrollTop = saved.atBottom ? pre.scrollHeight : saved.scrollTop;
}

// Call outputs are <pre> boxes with their own scrollbars, keyed by the call
// card and the box's position in it.
function callScrollBoxes(main) {
  const boxes = new Map();
  for (const card of main.querySelectorAll('details.call')) {
    if (!card.dataset.key) continue;
    card.querySelectorAll('pre').forEach((pre, i) => boxes.set(card.dataset.key + '/' + i, pre));
  }
  return boxes;
}
function captureCallScroll(main) {
  const saved = new Map();
  for (const [key, pre] of callScrollBoxes(main)) {
    if (pre.scrollTop > 0 || pre.scrollLeft > 0) saved.set(key, [pre.scrollTop, pre.scrollLeft]);
  }
  return saved;
}
function restoreCallScroll(main, saved) {
  if (saved.size === 0) return;
  for (const [key, pre] of callScrollBoxes(main)) {
    const position = saved.get(key);
    if (position) [pre.scrollTop, pre.scrollLeft] = position;
  }
}

// Phones get the native Enter (newline) and no autofocus (it pops the keyboard).
function isTouchPhone() {
  return matchMedia("(max-width: 760px) and (pointer: coarse)").matches;
}

function focusComposer() {
  if (isTouchPhone()) return;
  const input = document.getElementById('composer-input');
  if (!input || input.disabled) return;
  try { input.focus({ preventScroll: true }); }
  catch (_) { input.focus(); }
}

function renderLogs() {
  if (!state.logsOpen) return '';
  if (!state.logs) {
    return '<div class="logs"><div class="logs-head"><span>execution logs</span></div><pre>Loading...</pre></div>';
  }
  const rows = state.logs.map((entry) => {
    const source = shortChildId(entry.execution_id || '') + ' ' + shortFfqn(entry.ffqn || '');
    const text = entry.type === 'stream' ? decodeStream(entry.payload) : String(entry.message || '');
    const level = entry.level ? ' level-' + esc(entry.level) : '';
    return '<span class="source">[' + esc(source.trim()) + ']</span> '
      + '<span class="' + level.trim() + '">' + esc(text.replace(/\\n$/, '')) + '</span>';
  });
  return '<div class="logs"><div class="logs-head"><span>execution logs · ' + rows.length
    + ' entries</span><button type="button" id="logs-refresh">refresh</button></div><pre>'
    + (rows.join('\\n') || '(no logs yet)') + '</pre></div>';
}

function shortFfqn(ffqn) {
  const slash = ffqn.lastIndexOf('/');
  return slash === -1 ? ffqn : ffqn.substring(slash + 1);
}

function decodeStream(payload) {
  try {
    const bytes = Uint8Array.from(atob(payload || ''), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch (_) { return String(payload || ''); }
}

// The toggle buttons live in the sticky .detail-head, always visible, but the
// slots they reveal sit right below it at the very top of the scrollable
// transcript. In a long conversation that top is scrolled out of view, so
// opening either slot silently did nothing until the user scrolled up
// manually. Bring the slot up to just under the sticky header instead.
function scrollSlotIntoView(slot) {
  if (!slot) return;
  const main = document.getElementById('detail');
  const head = main?.querySelector('.detail-head');
  if (!main) return;
  main.scrollTop = slot.offsetTop - (head ? head.offsetHeight : 0);
}

async function toggleLogs() {
  state.logsOpen = !state.logsOpen;
  updateLogsSlot();
  if (state.logsOpen) {
    scrollSlotIntoView(document.getElementById('logs-slot'));
    await refreshLogs();
  }
}

// The system prompt (assembled at session start) hides behind a meta-row link
// and renders as markdown once revealed.
function renderSysprompt() {
  const prompt = state.detail?.system_prompt;
  if (!state.syspromptOpen || !prompt) return '';
  return '<div class="call sysprompt"><div class="label">system prompt</div>'
    + renderedMarkdownHtml('', prompt) + '</div>';
}

function toggleSysprompt() {
  state.syspromptOpen = !state.syspromptOpen;
  const slot = document.getElementById('sysprompt-slot');
  if (!slot) return;
  slot.innerHTML = renderSysprompt();
  hydrateDisplayBlocks(slot);
  if (state.syspromptOpen) scrollSlotIntoView(slot);
}

function updateLogsSlot() {
  const slot = document.getElementById('logs-slot');
  if (!slot) return;
  const saved = captureLogsScroll();
  slot.innerHTML = renderLogs();
  slot.querySelector('#logs-refresh')?.addEventListener('click', refreshLogs);
  restoreLogsScroll(saved);
}

async function refreshLogs() {
  if (!state.selected) return;
  if (logsRequest) return logsRequest;
  const selected = state.selected;
  const cursor = state.logsCursor;
  logsRequest = (async () => {
    try {
      const suffix = cursor ? '?cursor=' + encodeURIComponent(cursor) : '';
      const r = await fetch('/api/logs/' + encodeURIComponent(selected) + suffix, {
        headers: { accept: 'application/json' },
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
      if (selected !== state.selected) return;
      if (!state.logs) state.logs = [];
      state.logs.push(...(data.logs || []));
      state.logsCursor = data.cursor || state.logsCursor;
    } catch (e) {
      if (selected !== state.selected) return;
      if (!state.logs) state.logs = [];
      state.logs.push({ execution_id: selected, ffqn: '', level: 'error', message: String(e) });
    } finally {
      logsRequest = null;
      if (selected === state.selected) updateLogsSlot();
    }
  })();
  return logsRequest;
}

function displayBlocksHtml(blocks, latencyMs) {
  const list = blocks || [];
  // The LLM latency (request to reply) covers the whole completion, so anchor it
  // to the thinking bubble when the model narrated its reasoning; otherwise fall
  // back to the last block so the latency is never dropped.
  let anchor = -1;
  for (let i = 0; i < list.length; i += 1) if (list[i].kind === 'thinking') anchor = i;
  if (anchor === -1) anchor = list.length - 1;
  return list.map((block, index) => {
    const latency = index === anchor ? latencyHtml(latencyMs, 'LLM latency') : '';
    if (block.kind === 'thinking') {
      return '<div class="bubble thinking"><div class="bubble-head"><div class="label">thinking</div>'
        + latency + '</div>'
        + renderedMarkdownHtml('', block.content || '') + '</div>';
    }
    if (block.kind === 'mermaid') {
      return '<div class="bubble mermaid-block"><div class="bubble-head"><div class="label">diagram</div>'
        + latency + '</div>'
        + '<div class="mermaid-source" data-source="' + sourceData(block.content || '') + '"></div></div>';
    }
    return '<div class="bubble markdown"><div class="bubble-head"><div class="label">agent</div>'
      + latency + '</div>' + renderedMarkdownHtml('', block.content || '') + '</div>';
  }).join('');
}

function latencyHtml(milliseconds, title = 'latency', prefix = '') {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '';
  let label;
  if (milliseconds < 1000) label = Math.round(milliseconds) + 'ms';
  else if (milliseconds < 10000) label = (milliseconds / 1000).toFixed(2) + 's';
  else if (milliseconds < 60000) label = (milliseconds / 1000).toFixed(1) + 's';
  else label = Math.floor(milliseconds / 60000) + 'm '
    + Math.round((milliseconds % 60000) / 1000) + 's';
  return '<span class="latency" title="' + esc(title) + '">' + esc(prefix + label) + '</span>';
}

function sourceData(source) {
  return esc(encodeURIComponent(source));
}

function renderedMarkdownHtml(classes, source) {
  const cls = classes ? classes + ' rendered-markdown' : 'rendered-markdown';
  return '<div class="' + esc(cls) + '" data-source="' + sourceData(source) + '"></div>';
}

function hydrateDisplayBlocks(root, attempt = 0, keepAtBottom = false) {
  let retryMarkdown = false;
  let hydrated = false;
  for (const el of root.querySelectorAll('.rendered-markdown[data-source]')) {
    const source = decodeURIComponent(el.dataset.source || '');
    if (window.marked && window.DOMPurify) {
      el.innerHTML = window.DOMPurify.sanitize(window.marked.parse(source));
      el.removeAttribute('data-source');
      hydrated = true;
    } else {
      el.innerHTML = preBlock(source);
      retryMarkdown = true;
    }
  }
  if (hydrated && keepAtBottom) scrollTranscriptToBottom();
  if (retryMarkdown && attempt < 50) {
    setTimeout(() => hydrateDisplayBlocks(root, attempt + 1, keepAtBottom), 100);
  }

  const diagrams = [];
  for (const el of root.querySelectorAll('.mermaid-source[data-source]')) {
    el.textContent = decodeURIComponent(el.dataset.source || '');
    el.classList.add('mermaid');
    el.removeAttribute('data-source');
    diagrams.push(el);
  }
  if (diagrams.length) renderMermaidWhenReady(diagrams, 0, keepAtBottom);
}

function renderMermaidWhenReady(nodes, attempt, keepAtBottom) {
  if (typeof window.renderMermaidBlocks === 'function') {
    window.renderMermaidBlocks(nodes).catch((error) => {
      for (const el of nodes) {
        if (!el.querySelector('svg')) {
          el.className = 'render-error';
          el.textContent = 'Mermaid render failed: ' + String(error);
        }
      }
    }).finally(() => {
      if (keepAtBottom) scrollTranscriptToBottom();
    });
  } else if (attempt < 20) {
    setTimeout(() => renderMermaidWhenReady(nodes, attempt + 1, keepAtBottom), 100);
  }
}

// Group the flat timeline (agent steps, user messages, shell commands, and the
// terminal response/error) into conversation turns keyed by turn_index. A turn
// is one user input through the agent's final response, error, or yield. Items
// arrive in chronological order and carry their own turn_index; an optimistic
// item with no durable turn_index yet attaches to the turn in progress.
function groupTurns(items) {
  const groups = [];
  let current = null;
  for (const item of items) {
    const idx = Number.isInteger(item.turn_index) ? item.turn_index : null;
    if (!current || (idx !== null && current.turn_index !== null && idx !== current.turn_index)) {
      current = { turn_index: idx, items: [] };
      groups.push(current);
    }
    if (idx !== null && current.turn_index === null) current.turn_index = idx;
    current.items.push(item);
  }
  return groups;
}

// A step is one LLM invocation: a tool-calling reply or the final assistant
// response. A user-typed shell command (source 'shell') and the turn-limit
// error are turn events, not steps, so they do not count toward the step total.
function isAgentStep(item) {
  return (item.kind === 'tool_calls' && item.source !== 'shell')
    || item.kind === 'assistant_response';
}

function renderTurnGroup(group, ordinal) {
  const number = Number.isInteger(group.turn_index) ? group.turn_index + 1 : ordinal + 1;
  const stepCount = group.items.filter(isAgentStep).length;
  let toolCallCount = 0;
  for (const item of group.items) {
    if (item.kind === 'tool_calls') toolCallCount += (item.calls || []).length;
  }
  // The terminal item (final response, turn-limit error, or completed shell
  // command) carries the whole-turn latency from the user prompt to that point.
  const terminal = [...group.items].reverse().find((item) => item.turn_complete === true);
  const totalLatencyMs = terminal ? terminal.total_latency_ms : null;

  let stepNumber = 0;
  let body = '';
  for (const item of group.items) {
    if (item.kind === 'user_message') {
      const sender = item.sender;
      if (sender?.kind === "peer") {
        body += '<div class="bubble peer"><div class="label">Peer'
          + (sender.name ? ': ' + esc(sender.name) : '') + '</div>'
          + (sender.execution_id ? '<code class="peer-execution-id">' + esc(sender.execution_id) + '</code>' : '<div class="label">Execution ID unavailable</div>')
          + preBlock(item.text) + '</div>';
      } else {
        const human = sender?.kind === "user";
        body += '<div class="bubble' + (human ? ' user' : '') + '"><div class="label">'
          + (human ? 'user' : 'message (unattributed)') + '</div>' + preBlock(item.text) + '</div>';
      }
    } else if (item.kind === 'question') {
      body += '<div class="bubble"><div class="label">question</div>'
        + renderedMarkdownHtml('ask-question', item.text) + '</div>';
    } else if (item.kind === 'answer') {
      body += '<div class="bubble user"><div class="label">answer</div>' + preBlock(item.text) + '</div>';
    } else if (isAgentStep(item)) {
      stepNumber += 1;
      body += renderStep(item, number, stepNumber);
    } else if (item.kind === 'tool_calls') {
      body += renderShellStep(item, number);
    } else if (item.kind === 'error') {
      body += renderTurnError(item);
    }
  }
  return '<div class="turn">'
    + turnGroupHeader(number, stepCount, toolCallCount, totalLatencyMs) + body + '</div>';
}

function turnGroupHeader(number, stepCount, toolCallCount, totalLatencyMs) {
  const parts = ['Turn ' + number,
    stepCount + ' step' + (stepCount === 1 ? '' : 's'),
    toolCallCount + ' tool call' + (toolCallCount === 1 ? '' : 's')];
  return '<div class="turn-header"><span>' + esc(parts.join(' · ')) + '</span>'
    + latencyHtml(totalLatencyMs, 'total turn latency', 'total ') + '</div>';
}

// One step: the LLM latency lives in the step header (so it stays visible even
// for a silent step that emitted no narration), the narration renders beneath
// it, then the tool calls or the turn-complete marker.
function renderStep(step, turnNumber, stepNumber) {
  const header = '<div class="step-header"><span>Step ' + stepNumber + '</span>'
    + latencyHtml(step.llm_latency_ms, 'LLM latency', 'LLM ') + '</div>';
  if (step.kind === 'assistant_response') {
    return '<div class="step">' + header
      + '<div class="turn-final">turn complete</div>'
      + displayBlocksHtml(step.blocks) + '</div>';
  }
  const calls = (step.calls || []).map((call, k) =>
    renderCall(call, 't' + turnNumber + 's' + stepNumber + 'c' + k)).join('');
  return '<div class="step">' + header
    + displayBlocksHtml(step.blocks)
    + '<div class="calls">' + calls + '</div></div>';
}

// A user-typed shell command runs directly against the session, without an LLM
// step, so it renders as a bare tool call rather than a numbered step.
function renderShellStep(item, turnNumber) {
  const calls = (item.calls || []).map((call, k) =>
    renderCall(call, 't' + turnNumber + 'shell' + k)).join('');
  return '<div class="step"><div class="step-header"><span>shell command</span></div>'
    + '<div class="calls">' + calls + '</div></div>';
}

function renderTurnError(item) {
  return displayBlocksHtml(item.blocks)
    + '<div class="bubble error"><div class="bubble-head"><div class="label">error</div></div>'
    + preBlock(item.text) + '</div>';
}

function renderCall(call, keyBase) {
  const name = call && typeof call.name === 'string' ? call.name : '?';
  const callLatencyTitle = name === 'bash' ? 'bash latency' : 'tool latency';
  const argsBlock = renderCallArgs(name, call && call.args);
  const key = call.child_id || keyBase;
  const childLink = call.child_id
    ? ' <a class="child-link" href="' + esc(execLink(call.child_id)) + '" target="_blank" rel="noopener" title="open in obelisk web UI">' + esc(shortChildId(call.child_id)) + '</a>'
    : '';

  // Surface the latency in the summary so it is visible without expanding the
  // call; drop it from the expanded result heads to avoid duplication.
  const summaryLatency = latencyHtml(call.latency_ms, callLatencyTitle, 'in ');

  let pill, resultBlock;
  if ('ok' in call) {
    pill = '<span class="status-pill ok">ok</span>';
    if (name === 'bash' && isShellResult(call.ok)) {
      // Render stdout/stderr runs in write order (coalescing consecutive runs
      // of the same stream) so an error shows where it happened in the script.
      const outputChunks = call.ok.output || [];
      let streams = '';
      let ci = 0;
      while (ci < outputChunks.length) {
        const isErr = 'stderr' in outputChunks[ci];
        let text = '';
        while (ci < outputChunks.length && ('stderr' in outputChunks[ci]) === isErr) {
          text += isErr ? outputChunks[ci].stderr : outputChunks[ci].stdout;
          ci++;
        }
        streams += isErr
          ? preBlock(text, 'stderr')
          : preBlock(text);
      }
      if (!streams) streams = '<pre>(no output)</pre>';
      resultBlock = '<div class="result"><div class="response-head"><div class="key">exit '
        + esc(call.ok.exit_code) + '</div></div>' + streams + '</div>';
    } else {
      const out = typeof call.ok === 'string' ? call.ok : JSON.stringify(call.ok, null, 2);
      resultBlock = '<div class="result"><div class="response-head"><div class="key">ok</div>'
        + '</div>' + preBlock(out) + '</div>';
    }
  } else if ('err' in call) {
    pill = '<span class="status-pill err">err</span>';
    resultBlock = '<div class="result"><div class="response-head"><div class="key">err</div>'
      + '</div>' + preBlock(String(call.err)) + '</div>';
  } else {
    pill = '<span class="status-pill pending">pending</span>';
    resultBlock = '';
  }

  // A bash script still running exposes its own stop control next to the
  // thing being interrupted (the offer id arrives via shell-started events).
  const interruptButton = (!('ok' in call) && !('err' in call) && name === 'bash' && call.offer_id)
    ? '<button type="button" class="call-interrupt" data-offer="' + esc(call.offer_id)
      + '" title="stop this script at its next command boundary or sleep">stop</button>'
    : '';

  return '<details class="call" data-key="' + esc(key) + '"' + (call.open ? ' open' : '') + '>'
    + '<summary><code>' + esc(name) + '</code>' + childLink + callPreviewHtml(name, call && call.args)
    + '<span class="call-meta">' + pill + summaryLatency + interruptButton + '</span></summary>'
    + argsBlock
    + resultBlock
    + '</details>';
}

// One line of what the call does, readable while the card is collapsed.
function callPreviewHtml(name, args) {
  let text = '';
  if (name === 'bash' && args && typeof args.script === 'string') {
    text = args.script.split(PRE_LF).map((line) => line.trim()).find((line) => line !== '') || '';
  } else if (args && typeof args === 'object' && Object.keys(args).length > 0) {
    text = JSON.stringify(args);
  }
  return text ? '<span class="call-preview">' + esc(truncate(text, 200)) + '</span>' : '';
}

function isShellResult(value) {
  return value && typeof value === 'object'
    && Array.isArray(value.output)
    && Number.isInteger(value.exit_code);
}

// The bash tool's only meaningful arg is a multi-line shell script; show it
// verbatim (rendered newlines) instead of a JSON string with escaped newlines.
function renderCallArgs(name, args) {
  if (name === 'bash' && args && typeof args.script === 'string') {
    let html = '<div class="args"><div class="key">script</div>' + preBlock(args.script);
    if (typeof args.stdin === 'string' && args.stdin !== '') {
      html += '<div class="key">stdin</div>' + preBlock(args.stdin);
    }
    return html + '</div>';
  }
  const argsJson = args !== undefined ? JSON.stringify(args, null, 2) : '{}';
  return '<div class="args"><div class="key">args</div>' + preBlock(argsJson) + '</div>';
}

function shortChildId(id) {
  // Render the join_set tail (e.g. "o:7-get_1") for compactness.
  const dot = id.indexOf('.');
  return dot === -1 ? id : id.substring(dot + 1);
}

function renderFinal(d) {
  // Model-emitted responses are rendered with their turn. Fall back to the
  // workflow result only for old executions with no persisted response turn.
  const responseTurn = [...d.turns].reverse().find((t) => t.kind === 'assistant_response');
  if (responseTurn) return '';
  if (d.status !== 'finished') return '';
  const r = d.final_result;
  if (!r) return '';
  if (r.error) return '<div class="err-box">' + esc(r.error) + '</div>';
  if (typeof r.ok === 'string') return '<div class="bubble final"><div class="label">final</div>' + preBlock(r.ok) + '</div>';
  if (r.err === 'agent session cancelled') return '<p style="color: var(--muted)">Session cancelled.</p>';
  if (r.err !== undefined) return '<div class="err-box">Workflow err: ' + esc(String(r.err)) + '</div>';
  if (r.execution_failed !== undefined) return '<div class="err-box">Execution error: ' + esc(JSON.stringify(r.execution_failed)) + '</div>';
  return '';
}

function truncate(s, n) {
  return s.length > n ? s.substring(0, n) + '...' : s;
}

async function submitPrompt(prompt) {
  const btn = document.getElementById('composer-send');
  const backend = document.getElementById('new-backend')?.value || null;
  const effort = document.getElementById('new-effort')?.value || '';
  const api = document.getElementById('new-api')?.value || '';
  btn.disabled = true;
  try {
    const r = await fetch('/api/submit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt, backend, effort, api }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
    document.getElementById('composer-input').value = '';
    await refreshSidebar();
    setSelected(data.execution_id);
  } catch (e) {
    alert('Submit failed: ' + String(e));
  } finally {
    btn.disabled = false;
  }
}

async function createEmptySession() {
  const backend = document.getElementById('new-backend')?.value || null;
  const effort = document.getElementById('new-effort')?.value || '';
  const api = document.getElementById('new-api')?.value || '';
  try {
    const r = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ backend, effort, api }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
    await refreshSidebar();
    setSelected(data.execution_id);
    return data.execution_id;
  } catch (e) {
    alert('Create session failed: ' + String(e));
    return null;
  }
}

async function createSessionForShell(script) {
  const runId = await createEmptySession();
  if (!runId) return;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await refreshDetail();
    if (state.selected === runId && state.detail?.input_offer) {
      await sendShell(runId, script);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  alert('Shell session did not become ready');
}

async function submitAnswer(childId, answer) {
  try {
    const r = await fetch('/api/answer/' + encodeURIComponent(childId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answer }),
    });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      throw new Error(e.error || ('HTTP ' + r.status));
    }
    await refreshDetail();
  } catch (e) {
    alert('Answer failed: ' + String(e));
  }
}

// Arm a running script's interrupt offer: the script unwinds at its next
// durable boundary with exit 130 while the session itself stays alive.
async function interruptScript(runId, offerId, btn) {
  if (!runId || !offerId) return;
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'stopping'; }
  try {
    const r = await fetch('/api/interrupt/' + encodeURIComponent(runId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ offer_id: offerId }),
    });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      throw new Error(e.error || ('HTTP ' + r.status));
    }
    await refreshDetail();
  } catch (e) {
    alert('Interrupt failed: ' + String(e));
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

// Stop the agent's whole current turn: fulfils the same live input offer
// send/shell already use, with an interrupt payload instead, cancelling an
// in-flight LLM call immediately. Also arms any currently-running script's
// own interrupt offer, cutting it short too -- unlike the per-call inline
// "stop" next to a running script, which stops only that script and lets the
// agent loop continue with further tool calls.
async function stopAgent(runId) {
  const offer = state.detail?.input_offer || state.transcript?.input_offer;
  if (!runId || !offer?.id) return;
  const id = 'interrupt-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  const scriptOfferId = runningScriptOfferId(state.detail);
  const btn = document.getElementById('composer-stop');
  if (btn) { btn.disabled = true; btn.textContent = 'stopping'; }
  try {
    const requests = [
      fetch('/api/input/' + encodeURIComponent(runId), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ offer_id: offer.id, input: { interrupt: { id } } }),
      }),
    ];
    if (scriptOfferId) {
      requests.push(fetch('/api/interrupt/' + encodeURIComponent(runId), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ offer_id: scriptOfferId }),
      }));
    }
    for (const r of await Promise.all(requests)) {
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        throw new Error(e.error || ('HTTP ' + r.status));
      }
    }
    await refreshDetail();
  } catch (e) {
    alert('Stop failed: ' + String(e));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Stop'; }
  }
}

async function setPaused(runId, unpause) {
  try {
    const r = await fetch('/api/' + (unpause ? 'unpause' : 'pause') + '/' + encodeURIComponent(runId), { method: 'POST' });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      throw new Error(e.error || ('HTTP ' + r.status));
    }
    state.lastSig = null;
    await refreshDetail();
    await refreshSidebar();
  } catch (e) {
    alert((unpause ? 'Unpause' : 'Pause') + ' failed: ' + String(e));
  }
}

async function cancelRun(runId) {
  try {
    const r = await fetch('/api/cancel/' + encodeURIComponent(runId), { method: 'POST' });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      throw new Error(e.error || ('HTTP ' + r.status));
    }
    state.lastSig = null;
    await refreshDetail();
    await refreshSidebar();
  } catch (e) {
    alert('Cancel failed: ' + String(e));
  }
}

async function sendToAgent(runId, text) {
  const t = (text || '').trim();
  if (!t) return;
  const offer = state.detail?.input_offer || state.transcript?.input_offer;
  if (!offer?.id) return;
  const offerId = offer.id;
  const id = 'prompt-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  const optimisticMessage = {
    id,
    text: t,
    sender: { kind: "user", execution_id: null, name: null },
    created_at: new Date().toISOString(),
  };
  if (state.transcript) mergeUserMessages(state.transcript.user_messages, [optimisticMessage]);
  state.stickToBottom = true;
  if (state.detail) {
    state.detail.turns = buildCachedTurns(state.detail.created_at, state.detail.prompt);
    state.detail.input_offer = null;
    if (state.transcript) state.transcript.input_offer = null;
    state.lastSig = null;
    renderDetail(true);
  }
  const box = document.getElementById('composer-input');
  if (box) box.value = '';
  scrollTranscriptToBottom();
  try {
    const r = await fetch('/api/input/' + encodeURIComponent(runId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ offer_id: offerId, input: { prompt: { id, text: t } } }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
    await refreshDetail();
  } catch (e) {
    if (state.transcript) {
      state.transcript.user_messages = state.transcript.user_messages.filter((message) =>
        message.id !== id);
      state.transcript.input_offer = offer;
    }
    if (state.detail) {
      state.detail.input_offer = offer;
      state.detail.turns = buildCachedTurns(state.detail.created_at, state.detail.prompt);
      state.lastSig = null;
      renderDetail();
    }
    alert('Send failed: ' + String(e));
  }
}

async function sendShell(runId, script) {
  const text = (script || '').trim();
  if (!text) return;
  const offer = state.detail?.input_offer || state.transcript?.input_offer;
  if (!offer?.id) return;
  const offerId = offer.id;
  const id = 'shell-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  const optimisticEvent = {
    kind: 'shell_command',
    id,
    script: text,
    created_at: new Date().toISOString(),
  };
  state.pendingShell = { id, runId };
  if (state.transcript) mergeShellEvents(state.transcript.shell_events, [optimisticEvent]);
  state.stickToBottom = true;
  if (state.detail) {
    state.detail.turns = buildCachedTurns(state.detail.created_at, state.detail.prompt);
    state.detail.input_offer = null;
    if (state.transcript) state.transcript.input_offer = null;
    state.lastSig = null;
    renderDetail(true);
  }
  const box = document.getElementById('composer-input');
  if (box) {
    box.value = '$ ';
    box.setSelectionRange(box.value.length, box.value.length);
  }
  scrollTranscriptToBottom();
  try {
    const r = await fetch('/api/input/' + encodeURIComponent(runId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ offer_id: offerId, input: { shell: { id, script: text, stdin: '' } } }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
    await refreshDetail();
  } catch (e) {
    state.pendingShell = null;
    if (state.transcript) {
      state.transcript.shell_events = state.transcript.shell_events.filter((event) =>
        !(event.kind === 'shell_command' && event.id === id));
      state.transcript.input_offer = offer;
    }
    if (state.detail) {
      state.detail.input_offer = offer;
      state.detail.turns = buildCachedTurns(state.detail.created_at, state.detail.prompt);
      state.lastSig = null;
      renderDetail();
    }
    alert('Shell command failed: ' + String(e));
  }
}

function sendComposer() {
  const input = document.getElementById('composer-input');
  const raw = input.value;
  const text = raw.trim();
  if (!text) return;
  const mode = composerMode();
  if (mode === 'closed') return;
  const shell = raw.startsWith('$');
  if (shell) {
    const script = raw.slice(1).trim();
    if (script && mode === 'say') sendShell(state.selected, script);
    else if (script) createSessionForShell(script);
  } else if (mode === 'say') sendToAgent(state.selected, text);
  else submitPrompt(text);
}

document.getElementById('composer-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  sendComposer();
});

document.getElementById('composer-stop').addEventListener('click', () => {
  stopAgent(state.selected);
});

// Enter sends; Shift+Enter inserts a newline (chat-composer convention).
document.getElementById('composer-input').addEventListener('keydown', (ev) => {
  if (!ev.isComposing && !isTouchPhone() && ev.key === 'Enter' && !ev.shiftKey) {
    ev.preventDefault();
    if (document.getElementById('composer-send').disabled) return;
    sendComposer();
    scrollTranscriptToBottom();
  }
});

// Tracks whether poll-driven updates should keep following the transcript
// down (see state.stickToBottom): true while the user is scrolled near the
// bottom, false once they scroll up (e.g. to read the expanded system
// prompt), true again if they scroll back down themselves.
document.getElementById('detail').addEventListener('scroll', () => {
  state.stickToBottom = isNearBottom(document.getElementById('detail'));
});

function setRunsOpen(open) {
  document.querySelector("aside").classList.toggle("runs-open", open);
  document.getElementById("toggle-runs").setAttribute("aria-expanded", String(open));
}
document.getElementById("toggle-runs").addEventListener("click", () => {
  setRunsOpen(!document.querySelector("aside").classList.contains("runs-open"));
});

document.getElementById('new-convo').addEventListener('click', () => {
  // Reset to the empty 'new' composer so the model/effort pickers are visible and
  // the user can choose before starting. The run is created on the first prompt
  // (submitPrompt) or shell command (createSessionForShell), both of which read
  // the chosen model; creating a session here instead would lock in the default.
  setSelected(null);
  document.getElementById('composer-input').value = '';
  focusComposer();
});

async function loadModels() {
  const sel = document.getElementById('new-backend');
  if (!sel) return;
  try {
    const r = await fetch('/api/models', { headers: { accept: 'application/json' } });
    if (!r.ok) return;
    const data = await r.json();
    const models = Array.isArray(data.models) ? data.models : [];
    sel.innerHTML = models.map((m) =>
      '<option value="' + esc(m.id) + '">' + esc(m.label || m.id) + '</option>').join('');
    // The default api option names the API the selected model resolves to.
    const showDefaultApi = () => {
      const option = document.querySelector('#new-api option[value=""]');
      const model = models.find((m) => m.id === sel.value);
      const api = model && document.querySelector('#new-api option[value="' + CSS.escape(model.api_type || '') + '"]');
      if (option) option.textContent = 'pre-selected: ' + (api ? api.textContent : 'default');
    };
    sel.addEventListener('change', showDefaultApi);
    showDefaultApi();
  } catch (_) { /* leave the select empty; submit sends no backend override */ }
}

readSelectedFromUrl();
loadModels();
refreshSidebar();
refreshDetail();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(sidebarTimer);
    clearTimeout(detailTimer);
    closeWatch();
    watchKey = null;
    return;
  }
  refreshSidebar();
  refreshDetail();
});
</script>
</body>
</html>`;
