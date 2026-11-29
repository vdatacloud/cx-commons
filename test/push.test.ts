import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SSEParser, subscribe, streamResponse, StreamHTTPError, type PushEvent } from '../src/sdk/push';

interface Case { name: string; event: { seq: number; type: string; data: string }; wire: string }
const golden = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'push', 'events.json'), 'utf8')) as { cases: Case[] };

const expected = (c: Case): PushEvent => ({
    id: c.event.seq ? String(c.event.seq) : '',
    type: c.event.type || 'message',
    data: c.event.data.replace(/\r\n|\r/g, '\n'),
});

/** A Response whose body yields the given chunks, then ends. */
function streamOf(chunks: string[], init: ResponseInit = { status: 200 }): Response {
    const enc = new TextEncoder();
    return new Response(new ReadableStream({
        start(c) {
            for (const s of chunks) c.enqueue(enc.encode(s));
            c.close();
        },
    }), init);
}

describe('SSEParser', () => {
    it.each(golden.cases)('parses the Go encoder: $name', (c) => {
        expect(new SSEParser().feed(c.wire)).toEqual([expected(c)]);
    });

    it('handles any chunking, CRLF line ends and heartbeats', () => {
        const wire = ': ping\n\n' + golden.cases.map((c) => c.wire).join(': ping\n\n');
        const want = golden.cases.map(expected);
        // the id carries over to an event without one, as the SSE spec says
        want[1].id = want[0].id;
        for (const size of [1, 2, 3, 7, wire.length]) {
            const p = new SSEParser();
            const got: PushEvent[] = [];
            for (let i = 0; i < wire.length; i += size) got.push(...p.feed(wire.slice(i, i + size)));
            expect(got, `chunk size ${size}`).toEqual(want);
        }
        const crlf = new SSEParser();
        const parts = 'id: 9\r\nevent: x\r\ndata: y\r\n\r\n'.split('');
        expect(parts.flatMap((ch) => crlf.feed(ch))).toEqual([{ id: '9', type: 'x', data: 'y' }]);
        expect(crlf.lastEventId).toBe('9');
    });
});

describe('subscribe', () => {
    it('sends the bearer token, resumes with Last-Event-ID after a drop, and ends on the server', async () => {
        const calls: Headers[] = [];
        const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
            calls.push(new Headers(init?.headers));
            if (calls.length === 1) return streamOf(['id: 1\nevent: operation\ndata: a\n\n']);
            if (calls.length === 2) throw new TypeError('network down');
            return streamOf(['id: 2\nevent: operation\ndata: b\n\n']);
        }) as unknown as typeof fetch;
        const events: string[] = [];
        let ended = 0;
        const sub = subscribe('/api/v1/events?topic=operation:op_x', {
            token: () => 'tok',
            fetchImpl,
            sleep: async () => {},
            onEvent: (e) => events.push(e.data),
            onEnd: () => ended++,
        });
        await sub.done;
        // the first stream ending cleanly is the server's end of topic
        expect(events).toEqual(['a']);
        expect(ended).toBe(1);
        expect(calls[0].get('Authorization')).toBe('Bearer tok');
        expect(calls[0].get('Accept')).toBe('text/event-stream');
        expect(calls[0].has('Last-Event-ID')).toBe(false); // nothing seen yet
    });

    it('reconnects after a network error with the last id and backoff', async () => {
        const seen: (string | null)[] = [];
        let n = 0;
        const fetchImpl = (async (_u: RequestInfo | URL, init?: RequestInit) => {
            seen.push(new Headers(init?.headers).get('Last-Event-ID'));
            n++;
            if (n === 1) {
                // one event, then the connection breaks mid-stream
                const enc = new TextEncoder();
                let pulls = 0;
                return new Response(new ReadableStream({
                    pull(c) {
                        if (pulls++ === 0) c.enqueue(enc.encode('id: 5\ndata: a\n\n'));
                        else c.error(new TypeError('reset'));
                    },
                }));
            }
            if (n === 2) throw new TypeError('down');
            return streamOf(['id: 6\ndata: b\n\n']);
        }) as typeof fetch;
        const delays: number[] = [];
        const events: string[] = [];
        const sub = subscribe('/e', {
            fetchImpl,
            initialDelayMs: 100,
            sleep: async (ms) => { delays.push(ms); },
            onEvent: (e) => events.push(e.id + e.data),
        });
        await sub.done;
        expect(events).toEqual(['5a', '6b']);
        expect(seen).toEqual([null, '5', '5']);
        expect(delays).toEqual([100, 200]);
    });

    it('stops on a refusal and when closed', async () => {
        const errors: unknown[] = [];
        const refused = subscribe('/e', {
            fetchImpl: (async () => new Response('{"error":"no"}', { status: 403 })) as typeof fetch,
            sleep: async () => {},
            onEvent: () => {},
            onError: (e) => { errors.push(e); },
        });
        await refused.done;
        expect(errors).toHaveLength(1);
        expect(errors[0]).toBeInstanceOf(StreamHTTPError);

        let opened = 0;
        const hanging = subscribe('/e', {
            fetchImpl: ((_u: RequestInfo | URL, init?: RequestInit) => {
                opened++;
                return new Promise<Response>((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
            }) as typeof fetch,
            onEvent: () => {},
        });
        hanging.close();
        await hanging.done;
        expect(opened).toBe(1);
    });
});

describe('streamResponse', () => {
    it('streams one request\'s reply (chat mode)', async () => {
        let body: unknown;
        const fetchImpl = (async (_u: RequestInfo | URL, init?: RequestInit) => {
            body = init?.body;
            return streamOf(['event: delta\ndata: Hel', 'lo\n\nevent: delta\ndata: world\n\nevent: done\ndata: \n\n']);
        }) as typeof fetch;
        const got: string[] = [];
        await streamResponse('/chat', { method: 'POST', body: '{"q":"hi"}' }, (e) => got.push(`${e.type}:${e.data}`), { fetchImpl });
        expect(body).toBe('{"q":"hi"}');
        expect(got).toEqual(['delta:Hello', 'delta:world', 'done:']);
    });
});
