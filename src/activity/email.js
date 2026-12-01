// `email`: sends a message to the app owner through the cloud's email integration, a
// Resend-compatible `POST {EMAIL_URL}/emails`. The cloud fixes sender and recipient, and
// dedups a retried send from the same execution, so transient failures are thrown and left
// to the activity's retries.
class UsageError extends Error {}

const HELP = `usage: email --subject SUBJECT [--html] [BODY]

Sends an email to the owner of this app. BODY defaults to stdin; --html sends it as HTML
instead of plain text. Prints the message ID.
`;

export default async function email(stdin, args) {
    try {
        if (args.includes("--help") || args.includes("-h")) return output(HELP);
        const message = parse(stdin, args);
        const base = process.env["EMAIL_URL"]?.trim();
        if (!base) return output("", 1, "email: disabled; configure cloud.integrations email and EMAIL_URL\n");
        const response = await fetch(base.replace(/\/$/, "") + "/emails", {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify(message),
            redirect: "error",
        });
        const text = await response.text();
        let body;
        try {
            body = JSON.parse(text);
        } catch {
            body = null;
        }
        const detail = body?.message ? `${body.message} (${body.name})` : text;
        // In flight elsewhere, rate limited, or a server error: retry the activity.
        if (response.status === 409 && body?.name === "concurrent_idempotent_requests"
            || response.status === 429 || response.status >= 500) {
            throw new Error(`HTTP ${response.status}: ${detail}`);
        }
        if (!response.ok) return output("", 1, `email: HTTP ${response.status}: ${detail}\n`);
        return output(`${body?.id ?? ""}\n`);
    } catch (error) {
        if (!(error instanceof UsageError)) throw error;
        return output("", 2, `email: ${error.message}\n`);
    }
}

function parse(stdin, args) {
    let subject;
    let html = false;
    const rest = [];
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === "--subject" || arg === "-s") {
            if (i + 1 >= args.length) throw new UsageError("--subject needs a value");
            subject = args[++i];
        } else if (arg.startsWith("--subject=")) {
            subject = arg.slice("--subject=".length);
        } else if (arg === "--html") {
            html = true;
        } else if (arg === "--") {
            rest.push(...args.slice(i + 1));
            break;
        } else if (arg.startsWith("-") && arg !== "-") {
            throw new UsageError(`unknown option ${arg}\n${HELP}`);
        } else {
            rest.push(arg);
        }
    }
    if (!subject?.trim()) throw new UsageError(`--subject is required\n${HELP}`);
    if (rest.length > 1) throw new UsageError(`quote the body as one argument or pipe it on stdin\n${HELP}`);
    const body = rest.length && rest[0] !== "-" ? rest[0] : stdin;
    if (!body.trim()) throw new UsageError(`empty body; pass BODY or pipe it on stdin\n${HELP}`);
    return { subject, [html ? "html" : "text"]: body };
}

function output(stdout, exit_code = 0, stderr = "") {
    return { stdout, stderr, exit_code };
}
