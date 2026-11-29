// The browser side of the platform's one streaming standard (daml-escrow
// PLAN.md 112.0.8): server-sent events read with fetch, so the bearer token
// travels in the Authorization header. Browser EventSource can't send that
// header, and a token in the URL would land in access logs. Mirrors
// daml-escrow-commons push (Encode's wire format: test/fixtures/push).
//
// Two modes, as on the server:
//   - subscribe(): follow a topic (GET /events?topic=...), reconnecting with
//     Last-Event-ID and backoff, so a dropped stream loses nothing;
//   - streamResponse(): read one request's own streamed reply (e.g. a chat
//     turn: POST the message, the answer streams back); abort it to stop.

/** One server-sent event. */
export interface PushEvent {
    /** The SSE id (the topic's sequence number); '' when the server sent none. */
    id: string;
    /** The event name; 'message' when the server sent none. */
    type: string;
    data: string;
}

/**
 * An incremental SSE parser: feed it text as it arrives, in chunks of any
 * size, and it returns the events completed so far. Comment lines (the
 * server's heartbeat) are skipped.
 */
export class SSEParser {
    private buffer = '';
    private id = '';
    private type = '';
    private data: string[] = [];
    private sawField = false;

    feed(chunk: string): PushEvent[] {
        this.buffer += chunk;
        const out: PushEvent[] = [];
        let nl: number;
        while ((nl = this.nextLineEnd()) >= 0) {
            let line = this.buffer.slice(0, nl);
            // a CRLF pair is one line end
            const skip = this.buffer[nl] === '\r' && this.buffer[nl + 1] === '\n' ? 2 : 1;
            this.buffer = this.buffer.slice(nl + skip);
            if (line === '') {
                if (this.sawField) out.push({ id: this.id, type: this.type || 'message', data: this.data.join('\n') });
                this.type = '';
                this.data = [];
                this.sawField = false;
                continue;
            }
            if (line.startsWith(':')) continue;
            const colon = line.indexOf(':');
            const field = colon < 0 ? line : line.slice(0, colon);
            let value = colon < 0 ? '' : line.slice(colon + 1);
            if (value.startsWith(' ')) value = value.slice(1);
            line = '';
            switch (field) {
                case 'id':
                    if (!value.includes('\0')) this.id = value;
                    this.sawField = true;
                    break;
                case 'event':
                    this.type = value;
                    this.sawField = true;
                    break;
                case 'data':
                    this.data.push(value);
                    this.sawField = true;
                    break;
                // 'retry' and unknown fields are ignored
            }
        }
        return out;
    }

    /** The id of the last event seen: what to send as Last-Event-ID on reconnect. */
    get lastEventId(): string {
        return this.id;
    }

    private nextLineEnd(): number {
        const n = this.buffer.indexOf('\n');
        const r = this.buffer.indexOf('\r');
        if (r < 0) return n;
        if (n < 0) return r === this.buffer.length - 1 ? -1 : r; // a lone trailing CR may be half a CRLF
        return Math.min(n, r);
    }
}

export interface StreamOptions {
    /** The current access token; null sends no Authorization header. */
    token?: () => string | null;
    fetchImpl?: typeof fetch;
}

/** A non-2xx answer to a stream request. */
export class StreamHTTPError extends Error {
    constructor(readonly response: Response) {
        super(`stream refused: HTTP ${response.status}`);
        this.name = 'StreamHTTPError';
    }
}

async function openStream(url: string, init: RequestInit, opts: StreamOptions): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Accept', 'text/event-stream');
    const token = opts.token?.();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const response = await (opts.fetchImpl ?? fetch)(url, { ...init, headers, cache: 'no-store' });
    if (!response.ok || !response.body) throw new StreamHTTPError(response);
    return response;
}

async function pump(response: Response, parser: SSEParser, onEvent: (e: PushEvent) => void): Promise<void> {
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        for (const e of parser.feed(value)) onEvent(e);
    }
}

/**
 * Reads one request's streamed reply (mode b): resolves when the server ends
 * the stream, rejects on a refusal (StreamHTTPError) or a broken connection.
 * Pass an AbortSignal in init to stop it (e.g. a chat's Stop button).
 */
export async function streamResponse(url: string, init: RequestInit, onEvent: (e: PushEvent) => void, opts: StreamOptions = {}): Promise<void> {
    const response = await openStream(url, init, opts);
    await pump(response, new SSEParser(), onEvent);
}

export interface SubscribeOptions extends StreamOptions {
    onEvent: (e: PushEvent) => void;
    /** Each failed connection; the subscription keeps retrying unless this returns false. */
    onError?: (err: unknown, attempt: number) => boolean | void;
    /** Called once the server ends the stream on its own (the topic's final event). */
    onEnd?: () => void;
    /** Resume after this id (e.g. a snapshot's seq). */
    lastEventId?: string;
    /** Reconnect backoff: first delay and cap, ms (defaults 500 and 15000). */
    initialDelayMs?: number;
    maxDelayMs?: number;
    /** For tests: how to wait between attempts. */
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface Subscription {
    close(): void;
    /** Settles when the subscription ends (closed, ended by the server, or given up). */
    readonly done: Promise<void>;
}

const defaultSleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
    });

/**
 * Follows a topic (mode a): GET url as a stream, reconnecting after a drop
 * with Last-Event-ID and exponential backoff until close(), the server ends
 * the stream (onEnd), or onError returns false. A refusal (4xx) other than
 * 408/429 stops it: retrying won't help.
 */
export function subscribe(url: string, opts: SubscribeOptions): Subscription {
    const controller = new AbortController();
    const sleep = opts.sleep ?? defaultSleep;
    const initial = opts.initialDelayMs ?? 500;
    const max = opts.maxDelayMs ?? 15000;
    const parser = new SSEParser();
    let last = opts.lastEventId ?? '';

    const run = async () => {
        let attempt = 0;
        while (!controller.signal.aborted) {
            try {
                const headers: Record<string, string> = {};
                if (last) headers['Last-Event-ID'] = last;
                const response = await openStream(url, { method: 'GET', headers, signal: controller.signal }, opts);
                attempt = 0;
                await pump(response, parser, (e) => {
                    if (e.id) last = e.id;
                    opts.onEvent(e);
                });
                if (!controller.signal.aborted) opts.onEnd?.();
                return;
            } catch (err) {
                if (controller.signal.aborted) return;
                attempt++;
                const fatal = err instanceof StreamHTTPError && err.response.status >= 400 && err.response.status < 500
                    && err.response.status !== 408 && err.response.status !== 429;
                if (opts.onError?.(err, attempt) === false || fatal) return;
                const delay = Math.min(max, initial * 2 ** (attempt - 1));
                await sleep(delay, controller.signal);
            }
        }
    };
    const done = run();
    return { close: () => controller.abort(), done };
}
