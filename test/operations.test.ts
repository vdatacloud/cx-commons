// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    cancelOperation,
    followOperation,
    isCancellable,
    isTerminal,
    notCancellableState,
    operationFromEvent,
    operationFromResponse,
    type Operation,
} from '../src/sdk/operations';
import { mountOperationStatus, renderOperationStatus, hydrateOperationStatuses, formatElapsed } from '../src/sdk/operation-status';
import { ApiRequestError } from '../src/sdk/api-client';
import { registerMessages } from '../src/sdk/i18n';

const raw = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'operation', 'operation.json'), 'utf8'));
const wire = raw as Record<string, Operation>;
const notCancellable = raw.notCancellable as { code: string; status: number; details: { state: string } };
const accepted = wire.accepted;

const at = (state: Operation['state'], seq: number, extra: Partial<Operation> = {}): Operation => ({ ...accepted, state, seq, ...extra });
const sse = (op: Operation) => `id: ${op.seq}\nevent: operation\ndata: ${JSON.stringify(op)}\n\n`;
function streamOf(chunks: string[]): Response {
    const enc = new TextEncoder();
    return new Response(new ReadableStream({ start(c) { chunks.forEach((s) => c.enqueue(enc.encode(s))); c.close(); } }));
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
const noSleep = async () => {};

describe('the wire form', () => {
    it('reads every shared example', () => {
        expect(isTerminal(wire.accepted)).toBe(false);
        expect(isCancellable(wire.accepted)).toBe(true);
        expect(isTerminal(wire.committed)).toBe(true);
        expect(isCancellable(wire.committed)).toBe(false);
        expect(wire.rejected.error?.code).toBeTruthy();
        expect(accepted.links.events).toBe(`/api/v1/events?topic=operation:${accepted.operationId}`);
    });

    it('parses operation events only', () => {
        expect(operationFromEvent({ id: '1', type: 'operation', data: JSON.stringify(accepted) })?.operationId).toBe(accepted.operationId);
        expect(operationFromEvent({ id: '1', type: 'delta', data: JSON.stringify(accepted) })).toBeNull();
        expect(operationFromEvent({ id: '1', type: 'operation', data: 'not json' })).toBeNull();
    });

    it('reads a 202 and turns a refusal into an ApiRequestError', async () => {
        expect((await operationFromResponse(json(accepted, 202))).operationId).toBe(accepted.operationId);
        await expect(operationFromResponse(json({ code: 'FORBIDDEN', error: 'no', status: 403 }, 403))).rejects.toBeInstanceOf(ApiRequestError);
    });
});

describe('followOperation', () => {
    it('follows the stream to the end, dropping stale and duplicate events', async () => {
        const urls: string[] = [];
        const fetchImpl = (async (u: RequestInfo | URL, init?: RequestInit) => {
            urls.push(String(u));
            expect(new Headers(init?.headers).get('Last-Event-ID')).toBe(String(accepted.seq));
            return streamOf([sse(at('SUBMITTED', 2, { step: 1 })), sse(at('SUBMITTED', 2, { step: 1 })), sse(at('COMMITTED', 3))]);
        }) as typeof fetch;
        const seen: string[] = [];
        const final = await followOperation(accepted, { fetchImpl, sleep: noSleep, onUpdate: (o) => seen.push(o.state) });
        expect(final.state).toBe('COMMITTED');
        expect(seen).toEqual(['SUBMITTED', 'COMMITTED']);
        expect(urls).toEqual([accepted.links.events]);
    });

    it('falls back to polling when the stream is refused', async () => {
        let gets = 0;
        const fetchImpl = (async (u: RequestInfo | URL) => {
            if (String(u).includes('/events')) return new Response('', { status: 404 });
            gets++;
            return json(gets < 3 ? at('SUBMITTED', 1 + gets) : at('COMMITTED', 9));
        }) as typeof fetch;
        const final = await followOperation(accepted, { fetchImpl, sleep: noSleep, baseUrl: 'https://api.example' });
        expect(final.state).toBe('COMMITTED');
        expect(gets).toBe(3);
    });

    it('rejects when the operation itself can\'t be read', async () => {
        const fetchImpl = (async (u: RequestInfo | URL) =>
            String(u).includes('/events') ? new Response('', { status: 503 }) : json({ code: 'NOT_FOUND', error: 'gone', status: 404 }, 404)) as typeof fetch;
        await expect(followOperation(accepted, { fetchImpl, sleep: noSleep })).rejects.toBeInstanceOf(ApiRequestError);
    });

    it('recognises the shared too-late refusal', async () => {
        expect(notCancellable.status).toBe(409);
        const err = await cancelOperation(accepted, { fetchImpl: (async () => json(notCancellable, 409)) as typeof fetch }).catch((e) => e);
        expect(err).toBeInstanceOf(ApiRequestError);
        expect(notCancellableState(err)).toBe('SUBMITTED');
        expect(notCancellableState(new Error('x'))).toBeNull();
        expect(notCancellableState(new ApiRequestError({ code: 'FORBIDDEN', error: 'no', status: 403 }))).toBeNull();
    });

    it('cancels through the cancel link', async () => {
        let method = '';
        const fetchImpl = (async (u: RequestInfo | URL, init?: RequestInit) => {
            method = `${init?.method} ${String(u)}`;
            return json(at('QUEUED', 2, { cancelRequested: true }));
        }) as typeof fetch;
        const op = await cancelOperation(accepted, { fetchImpl });
        expect(method).toBe(`POST ${accepted.links.cancel}`);
        expect(op.cancelRequested).toBe(true);
        await expect(cancelOperation({ ...accepted, links: { ...accepted.links, cancel: undefined } })).rejects.toThrow(/no cancel link/);
    });
});

describe('operation status', () => {
    beforeEach(() => { document.body.innerHTML = ''; });

    it('shows state, step and Cancel only while cancellable', () => {
        const queued = renderOperationStatus(at('QUEUED', 1, { steps: 2 }), { onCancel: () => {} });
        expect(queued.getAttribute('role')).toBe('status');
        expect(queued.textContent).toContain('Queued');
        expect(queued.textContent).toContain('Step 1 of 2');
        expect(queued.querySelector('[data-operation-cancel]')).not.toBeNull();

        const submitted = renderOperationStatus(at('SUBMITTED', 2, { step: 2, steps: 2 }), { onCancel: () => {} });
        expect(submitted.textContent).toContain('Recording on the ledger');
        expect(submitted.querySelector('[data-operation-cancel]')).toBeNull();

        const fr = renderOperationStatus(at('AWAITING_SIGNER', 2), { locale: 'fr' });
        expect(fr.textContent).toContain('En attente d’un signataire');
    });

    it("shows an app's label for the kind, with its subject", () => {
        registerMessages({ en: { cx: { operation: { kind: { 'agreement.ratify': 'Ratifying {subject}' } } } } });
        const n = renderOperationStatus(at('SUBMITTED', 2, { kind: 'agreement.ratify', subject: 'agr-7' }));
        expect(n.textContent).toContain('Ratifying agr-7');
    });

    it('shows how long it has run, and ticks while it runs', () => {
        expect(formatElapsed(8_400)).toBe('8s');
        expect(formatElapsed(65_000)).toBe('1m 05s');
        expect(formatElapsed(3_720_000)).toBe('1h 02m');

        const t0 = '2026-11-29T10:00:00Z';
        const done = renderOperationStatus(at('COMMITTED', 4, { createdAt: t0, updatedAt: '2026-11-29T10:00:12Z' }));
        expect(done.querySelector('[data-operation-elapsed]')?.textContent).toBe('Took 12s');

        vi.useFakeTimers();
        try {
            const host = document.createElement('div');
            document.body.append(host);
            // the browser's clock is far off the server's: only the server's timestamps and the time since count
            vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
            const m = mountOperationStatus(host, at('AWAITING_SIGNER', 2, { createdAt: t0, updatedAt: '2026-11-29T10:00:03Z' }),
                { fetchImpl: () => new Promise<Response>(() => {}) });
            const text = () => host.querySelector('[data-operation-elapsed]')?.textContent;
            expect(text()).toBe('3s so far');
            vi.advanceTimersByTime(5_000);
            expect(text()).toBe('8s so far');
            m.stop();
            vi.advanceTimersByTime(5_000);
            expect(text()).toBe('8s so far');
        } finally {
            vi.useRealTimers();
        }
    });

    it('shows a refusal through the error notice', () => {
        const n = renderOperationStatus(wire.rejected);
        expect(n.dataset.operationState).toBe('REJECTED');
        expect(n.querySelector('[data-api-error-code]')?.getAttribute('data-api-error-code')).toBe(wire.rejected.error!.code);
    });

    it('mounts, follows to the end and cancels', async () => {
        const host = document.createElement('div');
        document.body.append(host);
        let cancelled = false;
        const fetchImpl = (async (u: RequestInfo | URL, init?: RequestInit) => {
            if (init?.method === 'POST') { cancelled = true; return json(at('CANCELLED', 2)); }
            // the stream stays open until aborted
            return new Promise<Response>((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
        }) as typeof fetch;
        const done: string[] = [];
        const m = mountOperationStatus(host, accepted, { fetchImpl, sleep: noSleep, onDone: (o) => done.push(o.state) });
        const button = host.querySelector<HTMLButtonElement>('[data-operation-cancel]')!;
        button.click();
        await new Promise((r) => setTimeout(r, 0));
        expect(cancelled).toBe(true);
        expect(host.textContent).toContain('Cancelled');
        expect(host.querySelector('[data-operation-cancel]')).toBeNull();
        m.stop();
        await m.done;
    });

    it('explains a refused cancel and shows where it really is', async () => {
        const host = document.createElement('div');
        document.body.append(host);
        const fetchImpl = (async (u: RequestInfo | URL, init?: RequestInit) => {
            // the worker submitted between render and click
            if (init?.method === 'POST') return json(notCancellable, 409);
            if (String(u).includes('/events')) {
                return new Promise<Response>((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
            }
            return json(at('SUBMITTED', 2, { step: 1 }));
        }) as typeof fetch;
        const m = mountOperationStatus(host, accepted, { fetchImpl, sleep: noSleep });
        host.querySelector<HTMLButtonElement>('[data-operation-cancel]')!.click();
        await new Promise((r) => setTimeout(r, 0));
        await new Promise((r) => setTimeout(r, 0));
        const note = host.querySelector<HTMLElement>('[data-operation-not-cancellable]');
        expect(note?.dataset.operationNotCancellable).toBe('SUBMITTED');
        expect(note?.textContent).toContain('Too late to cancel');
        expect(host.querySelector('[data-operation-state]')?.getAttribute('data-operation-state')).toBe('SUBMITTED');
        expect(host.querySelector('[data-operation-cancel]')).toBeNull();
        m.stop();
        await m.done;
    });

    it('hydrates the server fallback once', () => {
        document.body.innerHTML = `<div data-operation='${JSON.stringify(wire.committed).replace(/'/g, '&#39;')}'><p>COMMITTED</p></div><div data-operation="nope"><p>x</p></div>`;
        hydrateOperationStatuses(document);
        const [a, b] = document.querySelectorAll<HTMLElement>('[data-operation]');
        expect(a.textContent).toContain('Done');
        expect(a.dataset.operationRendered).toBe('');
        expect(b.textContent).toBe('x');
        hydrateOperationStatuses(document);
        expect(document.querySelectorAll('[role="status"]').length).toBe(1);
    });
});
