// `email`: sends a message to the app owner through the cloud's email integration, a
// Postmark-compatible `POST {EMAIL_URL}/email`. The cloud fixes sender and recipient.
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
        const response = await fetch(base.replace(/\/$/, "") + "/email", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                accept: "application/json",
                // The integration supplies the real token.
                "x-postmark-server-token": "integration",
            },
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
        if (!response.ok || body?.ErrorCode) {
            const detail = body?.Message ? `${body.Message} (code ${body.ErrorCode})` : text;
            return output("", 1, `email: HTTP ${response.status}: ${detail}\n`);
        }
        return output(`${body?.MessageID ?? ""}\n`);
    } catch (error) {
        return output("", error instanceof UsageError ? 2 : 1, `email: ${error.message ?? error}\n`);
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
    return { Subject: subject, [html ? "HtmlBody" : "TextBody"]: body };
}

function output(stdout, exit_code = 0, stderr = "") {
    return { stdout, stderr, exit_code };
}
