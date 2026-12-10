import { describe, expect, it, vi } from 'vitest';
import { createReportLogRenderer } from './report-log.js';

function makeList() {
    const rows = [];
    return {
        id: 'log', rows,
        ownerDocument: { createElement: () => ({}) },
        get firstElementChild() { return rows[0] ?? null; },
        get childElementCount() { return rows.length; },
        get scrollHeight() { return rows.length * 20; },
        replaceChildren(...nodes) { rows.splice(0, rows.length, ...nodes); },
        removeChild(node) { rows.splice(rows.indexOf(node), 1); },
        appendChild(node) { rows.push(node); },
    };
}

const makeEntries = n => Array.from({ length: n }, () => ({ id: 'unknown' }));

describe('report log rendering', () => {
    it('keeps survivor nodes even when a frame batches evictions and report IDs are absent or equal', () => {
        const list = makeList();
        const makeRow = vi.fn(entry => ({ entry }));
        const render = createReportLogRenderer(list, 'Empty', makeRow);
        const first = makeEntries(100);
        render(first);
        const survivingRows = list.rows.slice(3);
        const next = [...first.slice(3), ...makeEntries(3)];
        render(next);
        expect(makeRow).toHaveBeenCalledTimes(103);
        expect(list.rows).toHaveLength(100);
        survivingRows.forEach((row, i) => expect(list.rows[i]).toBe(row));
        list.rows.forEach((row, i) => expect(row.entry).toBe(next[i]));
        expect(list.scrollTop).toBe(list.scrollHeight);
        render(next);
        expect(makeRow).toHaveBeenCalledTimes(103);
    });

    it('replaces a fully evicted window and restores a single empty state on reset', () => {
        const list = makeList();
        const render = createReportLogRenderer(list, 'No reports.', entry => ({ entry }));
        render([]);
        const placeholder = list.firstElementChild;
        expect(placeholder).toMatchObject({ id: 'log-empty', className: 'uci-empty-state', textContent: 'No reports.' });
        render([]);
        expect(list.firstElementChild).toBe(placeholder);
        const a = makeEntries(2), b = makeEntries(2);
        render(a);
        render(b);
        expect(list.rows).toHaveLength(2);
        list.rows.forEach((row, i) => expect(row.entry).toBe(b[i]));
        render([]);
        expect(list.rows).toEqual([placeholder]);
        render(a);
        expect(list.rows).toHaveLength(2);
        expect(list.firstElementChild.entry).toBe(a[0]);
    });

    it('does not render a row for an absent panel', () => {
        const makeRow = vi.fn();
        createReportLogRenderer(null, 'Empty', makeRow)(makeEntries(1));
        expect(makeRow).not.toHaveBeenCalled();
    });
});
