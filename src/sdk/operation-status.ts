// One rendering of a long-running write's progress for every app
// (daml-escrow PLAN.md 112.0.8). Framework-free DOM, like api-error-notice:
// client code mounts it on the 202 it got back, and OperationStatus.astro
// hydrates through it. Every value is set with textContent.
//
// It follows the operation itself (sdk/operations followOperation: push,
// then polling), shows the state and step, offers Cancel only while a
// cancel can still stop it, and shows a failure through the platform's
// error notice.

import { renderApiErrorNotice } from './api-error-notice';
import { getTranslator, type Translator } from './i18n';
import {
    cancelOperation,
    followOperation,
    getOperation,
    notCancellableState,
    isCancellable,
    isTerminal,
    type Operation,
    type OperationClientOptions,
    type OperationState,
} from './operations';
import './cx-messages';

export interface OperationStatusOptions<R = unknown> extends OperationClientOptions {
    locale?: string;
    /** Follow it to the end (default true); false renders this state only. */
    follow?: boolean;
    /** Every change, after it is shown. */
    onUpdate?: (op: Operation<R>) => void;
    /** The terminal state, once. */
    onDone?: (op: Operation<R>) => void;
    /** Hide the Cancel button even when cancellable. */
    noCancel?: boolean;
}

// Class strings spelled out in full for Tailwind's scanner.
const TONE: Record<'running' | 'waiting' | 'done' | 'failed' | 'cancelled', { box: string; dot: string }> = {
    running: {
        box: 'border-brand-200 bg-brand-50 dark:border-brand-800 dark:bg-brand-900/30',
        dot: 'bg-brand-500 animate-pulse',
    },
    waiting: {
        box: 'border-status-proposed/30 bg-status-proposed/5 dark:border-status-proposed/20 dark:bg-status-proposed/10',
        dot: 'bg-status-proposed animate-pulse',
    },
    done: {
        box: 'border-status-settled/30 bg-status-settled/5 dark:border-status-settled/20 dark:bg-status-settled/10',
        dot: 'bg-status-settled',
    },
    failed: {
        box: 'border-status-disputed/30 bg-status-disputed/5 dark:border-status-disputed/20 dark:bg-status-disputed/10',
        dot: 'bg-status-disputed',
    },
    cancelled: {
        box: 'border-status-lapsed/30 bg-status-lapsed/5 dark:border-status-lapsed/20 dark:bg-status-lapsed/10',
        dot: 'bg-status-lapsed',
    },
};

function toneOf(s: OperationState): keyof typeof TONE {
    switch (s) {
        case 'COMMITTED': return 'done';
        case 'REJECTED':
        case 'TIMED_OUT': return 'failed';
        case 'CANCELLED': return 'cancelled';
        case 'AWAITING_SIGNER': return 'waiting';
        default: return 'running';
    }
}

const BUTTON = 'cx-caps rounded-md border border-slate-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
}

function stateLabel(t: Translator, op: Operation): string {
    return t.maybe(`cx.operation.state.${op.state}`) ?? op.state;
}

/** A duration as 8s, 1m 05s or 1h 02m. */
export function formatElapsed(ms: number): string {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** How long op has run by the server's clock: createdAt to its last change. */
export function serverElapsedMs(op: Pick<Operation, 'createdAt' | 'updatedAt'>): number {
    const d = Date.parse(op.updatedAt) - Date.parse(op.createdAt);
    return Number.isFinite(d) ? Math.max(0, d) : 0;
}

function elapsedText(t: Translator, op: Operation, ms: number): string {
    return t.t(isTerminal(op) ? 'cx.operation.took' : 'cx.operation.elapsed', { time: formatElapsed(ms) });
}

/** The operation's current state as an element (no following). elapsedMs
 * is how long it has run (default: by the server's clock, to its last change). */
export function renderOperationStatus<R>(op: Operation<R>, opts: OperationStatusOptions<R> & { onCancel?: () => void; cancelling?: boolean; elapsedMs?: number } = {}): HTMLElement {
    const t = getTranslator(opts.locale);
    const tone = TONE[toneOf(op.state)];
    const root = el('div', `rounded-2xl border p-4 text-sm text-slate-800 dark:text-slate-100 ${tone.box}`);
    root.setAttribute('role', 'status');
    root.setAttribute('aria-live', 'polite');
    root.dataset.operationId = op.operationId;
    root.dataset.operationState = op.state;

    const head = el('div', 'flex items-center justify-between gap-3');
    const left = el('div', 'flex min-w-0 items-center gap-3');
    left.append(el('span', `inline-flex h-2 w-2 shrink-0 rounded-full ${tone.dot}`));
    const label = el('div', 'min-w-0');
    label.append(el('p', 'font-semibold', stateLabel(t, op)));
    const sub: string[] = [];
    // an app's label for the kind, e.g. 'Ratifying {subject}'
    const kind = t.maybe(`cx.operation.kind.${op.kind}`, { subject: op.subject ?? '' });
    if (kind) sub.push(kind);
    if (op.steps > 1 && !isTerminal(op)) sub.push(t.t('cx.operation.step', { step: op.step || 1, steps: op.steps }));
    if (op.cancelRequested) sub.push(t.t('cx.operation.cancelRequested'));
    const line = el('p', 'text-xs text-slate-600 dark:text-slate-300', sub.join(' · '));
    const elapsed = el('span', 'tabular-nums', elapsedText(t, op, opts.elapsedMs ?? serverElapsedMs(op)));
    elapsed.dataset.operationElapsed = '';
    if (sub.length) line.append(' · ');
    line.append(elapsed);
    label.append(line);
    left.append(label);
    head.append(left);

    if (opts.onCancel && !opts.noCancel && isCancellable(op) && !op.cancelRequested) {
        const b = el('button', BUTTON, t.t(opts.cancelling ? 'cx.operation.cancelling' : 'cx.operation.cancel'));
        b.type = 'button';
        b.disabled = !!opts.cancelling;
        b.dataset.operationCancel = '';
        b.addEventListener('click', () => opts.onCancel?.());
        head.append(b);
    }
    root.append(head);

    if ((op.state === 'REJECTED' || op.state === 'TIMED_OUT') && op.error) {
        const box = el('div', 'mt-3');
        box.append(renderApiErrorNotice(op.error, { locale: opts.locale, level: 'summary' }));
        root.append(box);
    }
    return root;
}

export interface MountedOperationStatus<R> {
    /** Settles with the terminal operation (or the last one seen if following stopped). */
    readonly done: Promise<Operation<R>>;
    /** Stops following (the operation itself goes on). */
    stop(): void;
}

/**
 * Renders op into container and, unless follow is false, keeps it current
 * until it is terminal. Cancel (when shown) posts to links.cancel; a refusal
 * is shown in place.
 */
export function mountOperationStatus<R>(container: HTMLElement, op: Operation<R>, opts: OperationStatusOptions<R> = {}): MountedOperationStatus<R> {
    const controller = new AbortController();
    let current = op;
    let cancelling = false;
    let cancelError: HTMLElement | null = null; // a failed cancel request; cleared once the operation ends
    let cancelNote: HTMLElement | null = null; // "too late to cancel"; stays with the outcome it explains
    const t = getTranslator(opts.locale);
    // Elapsed by the server's clock at the last change, plus the time since
    // it arrived here: no skew between the browser's clock and the server's.
    let seenAt = Date.now();
    const elapsedMs = () => serverElapsedMs(current) + (isTerminal(current) ? 0 : Date.now() - seenAt);
    let ticker: ReturnType<typeof setInterval> | undefined;
    const stopTicking = () => {
        if (ticker !== undefined) clearInterval(ticker);
        ticker = undefined;
    };

    const draw = () => {
        const n = renderOperationStatus(current, { ...opts, cancelling, elapsedMs: elapsedMs(), onCancel: opts.noCancel ? undefined : cancel });
        if (cancelNote) n.append(cancelNote);
        if (cancelError) n.append(cancelError);
        container.replaceChildren(n);
    };
    const update = (next: Operation<R>) => {
        if (next.operationId !== current.operationId || next.seq < current.seq) return;
        current = next;
        seenAt = Date.now();
        if (isTerminal(next)) {
            cancelError = null;
            stopTicking();
        }
        draw();
        opts.onUpdate?.(next);
    };
    async function cancel() {
        if (cancelling) return;
        cancelling = true;
        cancelError = null;
        cancelNote = null;
        draw();
        try {
            update(await cancelOperation<R>(current, opts));
        } catch (err) {
            const late = notCancellableState(err);
            if (late) {
                // The server says it is past cancelling: say why, then show where it really is.
                cancelNote = el('p', 'mt-3 text-xs font-semibold text-slate-700 dark:text-slate-200', t.t('cx.operation.notCancellable', { state: late }));
                cancelNote.dataset.operationNotCancellable = late;
                try {
                    update(await getOperation<R>(current, opts));
                } catch {
                    // following continues; the note stands
                }
            } else {
                const apiError = (err as { apiError?: Parameters<typeof renderApiErrorNotice>[0] }).apiError;
                if (apiError) {
                    cancelError = el('div', 'mt-3');
                    cancelError.append(renderApiErrorNotice(apiError, { locale: opts.locale, level: 'summary' }));
                }
            }
        } finally {
            cancelling = false;
            draw();
        }
    }

    draw();
    if (opts.follow !== false && !isTerminal(op)) {
        // only the elapsed text changes each second (Cancel keeps its focus)
        ticker = setInterval(() => {
            const n = container.querySelector<HTMLElement>('[data-operation-elapsed]');
            if (n) n.textContent = elapsedText(t, current, elapsedMs());
        }, 1000);
    }
    let done: Promise<Operation<R>>;
    if (opts.follow === false || isTerminal(op)) {
        done = Promise.resolve(op);
        if (isTerminal(op)) opts.onDone?.(op);
    } else {
        done = followOperation<R>(op, { ...opts, signal: controller.signal, onUpdate: update })
            .then((final) => {
                update(final);
                opts.onDone?.(final);
                return final;
            })
            .catch(() => current)
            .finally(stopTicking);
    }
    return { done, stop: () => { stopTicking(); controller.abort(); } };
}

/**
 * Renders one [data-operation] host (OperationStatus.astro's server output):
 * its attribute holds the operation's JSON. Returns null when it was already
 * rendered or doesn't parse (the server fallback then stays).
 */
export function hydrateOperationStatus(host: HTMLElement, opts: OperationStatusOptions = {}): MountedOperationStatus<unknown> | null {
    if (host.dataset.operationRendered !== undefined) return null;
    try {
        const op = JSON.parse(host.dataset.operation ?? '') as Operation;
        if (!op || typeof op.operationId !== 'string' || !op.links) return null;
        host.dataset.operationRendered = '';
        return mountOperationStatus(host, op, { ...opts, locale: opts.locale ?? (host.dataset.operationLocale || undefined) });
    } catch {
        return null;
    }
}

/**
 * Renders every [data-operation] element under root not yet rendered. Pass
 * the token getter so following can authenticate.
 */
export function hydrateOperationStatuses(root: ParentNode = document, opts: OperationStatusOptions = {}): void {
    root.querySelectorAll<HTMLElement>('[data-operation]').forEach((host) => hydrateOperationStatus(host, opts));
}
