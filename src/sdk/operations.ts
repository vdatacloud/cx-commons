// A long-running write (daml-escrow PLAN.md 112.0.8): the service answers
// 202 Accepted with an Operation and the client follows it to a terminal
// state. Mirrors daml-escrow-commons operation (wire example:
// test/fixtures/operation/operation.json).
//
// followOperation() follows the push channel (sdk/push) and falls back to
// polling GET links.self when the stream can't be had, so a page always
// reaches the outcome.

import { errorFromResponse } from './api-client';
import { type ApiError } from './api-error';
import { subscribe, StreamHTTPError, type PushEvent, type StreamOptions } from './push';

export type OperationState = 'QUEUED' | 'AWAITING_SIGNER' | 'SUBMITTED' | 'COMMITTED' | 'REJECTED' | 'TIMED_OUT' | 'CANCELLED';

export interface OperationLinks {
    self: string;
    events: string;
    cancel?: string;
}

export interface Operation<R = unknown> {
    operationId: string;
    kind: string;
    state: OperationState;
    /** Increases with every change; the push event id. */
    seq: number;
    step: number;
    steps: number;
    subject?: string;
    result?: R;
    error?: ApiError;
    cancelRequested?: boolean;
    createdAt: string;
    updatedAt: string;
    links: OperationLinks;
}

/** The push event type of an operation change. */
export const OPERATION_EVENT = 'operation';

const TERMINAL: ReadonlySet<OperationState> = new Set(['COMMITTED', 'REJECTED', 'TIMED_OUT', 'CANCELLED']);

export function isTerminal(op: Pick<Operation, 'state'>): boolean {
    return TERMINAL.has(op.state);
}

/** Whether a cancel can still stop it (before submission, or waiting for a signer). */
export function isCancellable(op: Pick<Operation, 'state' | 'links'>): boolean {
    return (op.state === 'QUEUED' || op.state === 'AWAITING_SIGNER') && !!op.links.cancel;
}

/** Parses an operation push event; null for any other event. */
export function operationFromEvent<R = unknown>(e: PushEvent): Operation<R> | null {
    if (e.type !== OPERATION_EVENT) return null;
    try {
        const op = JSON.parse(e.data) as Operation<R>;
        return op && typeof op.operationId === 'string' && typeof op.state === 'string' ? op : null;
    } catch {
        return null;
    }
}

export interface OperationClientOptions extends StreamOptions {
    /** Prefix for the operation's relative links (e.g. the API origin); default ''. */
    baseUrl?: string;
}

function join(base: string | undefined, path: string): string {
    if (!base || /^https?:\/\//.test(path)) return path;
    return base.replace(/\/$/, '') + path;
}

async function call<R>(url: string, method: string, opts: OperationClientOptions): Promise<Operation<R>> {
    const headers = new Headers({ Accept: 'application/json' });
    const token = opts.token?.();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await (opts.fetchImpl ?? fetch)(url, { method, headers, cache: 'no-store' });
    if (!res.ok) throw await errorFromResponse(res);
    return (await res.json()) as Operation<R>;
}

/** Reads an operation's current state. */
export function getOperation<R = unknown>(op: Pick<Operation, 'links'>, opts: OperationClientOptions = {}): Promise<Operation<R>> {
    return call<R>(join(opts.baseUrl, op.links.self), 'GET', opts);
}

/**
 * Asks to cancel it. The answer is the operation with cancelRequested set,
 * or already CANCELLED; a 409 (ApiRequestError) means it is past cancelling.
 */
export function cancelOperation<R = unknown>(op: Pick<Operation, 'links' | 'operationId'>, opts: OperationClientOptions = {}): Promise<Operation<R>> {
    if (!op.links.cancel) return Promise.reject(new Error(`operation ${op.operationId} has no cancel link`));
    return call<R>(join(opts.baseUrl, op.links.cancel), 'POST', opts);
}

/** The apierror code of a cancel that came too late (409; details.state says where it is). */
export const NOT_CANCELLABLE = 'OPERATION_NOT_CANCELLABLE';

/**
 * The operation's state when err is a cancel refused as too late
 * (OPERATION_NOT_CANCELLABLE), else null: SUBMITTED (with the ledger, it
 * will finish on its own), COMMITTED (undo is a business action), or another
 * terminal state.
 */
export function notCancellableState(err: unknown): OperationState | null {
    const e = (err as { apiError?: ApiError } | null)?.apiError;
    if (!e || e.code !== NOT_CANCELLABLE) return null;
    const state = (e.details as { state?: unknown } | undefined)?.state;
    return typeof state === 'string' ? (state as OperationState) : 'SUBMITTED';
}

export interface FollowOptions<R> extends OperationClientOptions {
    /** Every change, in order (duplicates and stale versions are dropped). */
    onUpdate?: (op: Operation<R>) => void;
    /** Polling interval when the stream isn't available: first and cap, ms (defaults 1000 and 5000). */
    pollInitialMs?: number;
    pollMaxMs?: number;
    signal?: AbortSignal;
    /** For tests. */
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const defaultSleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
    });

/**
 * Follows op until it is terminal and resolves with that state. Uses the
 * push channel, resuming after op.seq; if the stream is refused, drops or
 * ends early, it reads the operation and, while still running, polls with
 * backoff. Rejects only when aborted or when the operation itself can't be
 * read (an ApiRequestError, e.g. 404 or 403).
 */
export async function followOperation<R = unknown>(op: Operation<R>, opts: FollowOptions<R> = {}): Promise<Operation<R>> {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const sleep = opts.sleep ?? defaultSleep;
    let latest = op;
    const accept = (next: Operation<R>) => {
        if (next.operationId !== op.operationId || next.seq <= latest.seq) return;
        latest = next;
        opts.onUpdate?.(next);
    };

    try {
        if (isTerminal(latest)) return latest;
        // 1. the stream, while it lasts
        await new Promise<void>((resolve) => {
            const sub = subscribe(join(opts.baseUrl, op.links.events), {
                token: opts.token,
                fetchImpl: opts.fetchImpl,
                sleep,
                lastEventId: String(op.seq),
                onEvent: (e) => {
                    const next = operationFromEvent<R>(e);
                    if (next) accept(next);
                    if (isTerminal(latest)) sub.close();
                },
                // a refusal, or a second drop in a row: fall back to polling
                onError: (err, attempt) => !(err instanceof StreamHTTPError) && attempt < 2,
            });
            controller.signal.addEventListener('abort', () => sub.close(), { once: true });
            void sub.done.then(resolve);
        });
        // 2. polling, until terminal
        let interval = opts.pollInitialMs ?? 1000;
        const max = opts.pollMaxMs ?? 5000;
        for (;;) {
            if (controller.signal.aborted) throw new DOMException('aborted', 'AbortError');
            if (isTerminal(latest)) return latest;
            accept(await getOperation<R>(latest, opts));
            if (isTerminal(latest)) return latest;
            await sleep(interval, controller.signal);
            interval = Math.min(max, interval * 2);
        }
    } finally {
        opts.signal?.removeEventListener('abort', onAbort);
    }
}

/**
 * Reads a 202 Accepted response as an Operation; a non-2xx is an
 * ApiRequestError. For callers that make the write themselves.
 */
export async function operationFromResponse<R = unknown>(res: Response): Promise<Operation<R>> {
    if (!res.ok) throw await errorFromResponse(res);
    const op = (await res.json()) as Operation<R>;
    if (!op || typeof op.operationId !== 'string' || !op.links) throw new Error(`HTTP ${res.status}: not an operation`);
    return op;
}
