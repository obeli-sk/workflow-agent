// Follow the statuses of the selected and listed runs, forwarding heartbeats to
// detect closed tabs. Each database append is a child execution of the
// session, so a new transcript event also bumps the run's `max_version`.

import { followStatuses } from "./obelisk-api.js";
import { pumpSse } from "./sse.js";
import { translate, watchIds } from "./watch-events.js";

export async function watchResponse({ run, ids }) {
    const statusIds = watchIds(run, ids);
    const readers = [];
    if (statusIds.length) readers.push((await followStatuses(statusIds)).body.getReader());
    const encoder = new TextEncoder();
    const body = new ReadableStream({
        async start(controller) {
            let open = true;
            const send = (text) => {
                if (!open) return;
                try { controller.enqueue(encoder.encode(text)); }
                catch (_) { open = false; }
            };
            send("retry: 5000\n\n");
            await Promise.all(readers.map((reader) => pumpSse(reader, (block) => {
                if (block.comment !== undefined) send(": heartbeat\n\n");
                else send(translate(block));
            }).catch(() => {})));
            send("event: end\ndata: {}\n\n");
            if (open) {
                try { controller.close(); } catch (_) { /* cancelled meanwhile */ }
            }
        },
        async cancel() {
            await Promise.all(readers.map((reader) => reader.cancel().catch(() => {})));
        },
    });
    return new Response(body, {
        headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
        },
    });
}
