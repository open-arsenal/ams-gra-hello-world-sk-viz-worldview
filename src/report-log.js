/** Render an append-only report list whose immutable entries can be evicted from the front. */
export function createReportLogRenderer(list, emptyText, createRow) {
    let lastRendered;

    return (entries) => {
        if (!list) return;

        if (entries.length === 0) {
            const id = `${list.id}-empty`;
            if (list.childElementCount !== 1 || list.firstElementChild.id !== id) {
                const empty = list.ownerDocument.createElement('li');
                empty.className = 'uci-empty-state';
                empty.id = id;
                empty.textContent = emptyText;
                list.replaceChildren(empty);
            }
            lastRendered = undefined;
            return;
        }

        // A frame may coalesce several appends. The old tail ends the surviving
        // prefix of the new list. Compare entries, not report IDs (which can be absent).
        const keep = entries.indexOf(lastRendered) + 1;
        if (keep === 0) {
            list.replaceChildren(); // initial placeholder, or an entirely new window
        } else {
            while (list.childElementCount > keep) list.removeChild(list.firstElementChild);
        }
        for (let i = keep; i < entries.length; i++) list.appendChild(createRow(entries[i]));

        lastRendered = entries[entries.length - 1];
        list.scrollTop = list.scrollHeight;
    };
}
