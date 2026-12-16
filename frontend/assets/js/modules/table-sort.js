export function initTableSorting() {
  const isSortable = header => {
    if (!header || header.hidden || header.closest('table.visually-hidden')) return false;
    const label = header.textContent.trim();
    return Boolean(label) && !/^(actions?|action)$/i.test(label);
  };

  const prepareHeaders = root => {
    const headers = root.matches?.('th[scope="col"]') ? [root, ...root.querySelectorAll('th[scope="col"]')] : root.querySelectorAll('th[scope="col"]');
    headers.forEach(header => {
      if (!isSortable(header)) return;
      header.classList.add('sortable-column');
      header.tabIndex = 0;
      if (!header.hasAttribute('aria-sort')) header.setAttribute('aria-sort', 'none');
    });
  };

  const sortValue = (cell, type) => {
    const raw = (cell?.dataset.sortValue || cell?.textContent || '').replace(/\s+/g, ' ').trim();
    if (!raw || raw === '—') return null;
    if (type === 'date') {
      const date = raw.match(/\b\d{4}-\d{2}-\d{2}\b|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+\d{4}\b/i)?.[0];
      const time = date ? Date.parse(date) : NaN;
      return Number.isNaN(time) ? raw.toLocaleLowerCase() : time;
    }
    if (type === 'number') {
      const number = raw.replace(/[−–]/g, '-').match(/-?\d[\d,]*(?:\.\d+)?/);
      return number ? Number(number[0].replace(/,/g, '')) : null;
    }
    return raw.toLocaleLowerCase();
  };

  const compare = (first, second, type) => {
    if (first === null) return second === null ? 0 : 1;
    if (second === null) return -1;
    if (typeof first === 'number' && typeof second === 'number') return first - second;
    return String(first).localeCompare(String(second), undefined, { numeric: true, sensitivity: 'base' });
  };

  const sortByHeader = header => {
    if (!isSortable(header)) return;
    const table = header.closest('table');
    const columnIndex = header.cellIndex;
    const ascending = header.getAttribute('aria-sort') !== 'ascending';
    const typeLabel = header.textContent.toLocaleLowerCase();
    const type = /date|dates|validity|expiry/.test(typeLabel) ? 'date'
      : /days|remaining|entitlement|awarded|used|scheduled/.test(typeLabel) ? 'number' : 'text';

    table.querySelectorAll('thead th[scope="col"]').forEach(column => {
      if (isSortable(column)) column.setAttribute('aria-sort', column === header ? (ascending ? 'ascending' : 'descending') : 'none');
    });

    table.querySelectorAll('tbody').forEach(body => {
      const rows = [...body.rows].map((row, index) => ({ row, index }))
        .filter(({ row }) => !row.querySelector('td.empty'));
      rows.sort((a, b) => {
        const first = sortValue(a.row.cells[columnIndex], type), second = sortValue(b.row.cells[columnIndex], type);
        if (first === null || second === null) return compare(first, second, type) || a.index - b.index;
        return (ascending ? compare(first, second, type) : compare(second, first, type)) || a.index - b.index;
      });
      const emptyRows = [...body.rows].filter(row => row.querySelector('td.empty'));
      [...rows.map(item => item.row), ...emptyRows].forEach(row => body.append(row));
    });
  };

  prepareHeaders(document);
  document.addEventListener('click', event => {
    const header = event.target.closest('th.sortable-column');
    if (header) sortByHeader(header);
  });
  document.addEventListener('keydown', event => {
    const header = event.target.closest('th.sortable-column');
    if (header && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      sortByHeader(header);
    }
  });
  new MutationObserver(changes => changes.forEach(change => change.addedNodes.forEach(node => {
    if (node.nodeType === Node.ELEMENT_NODE) prepareHeaders(node);
  }))).observe(document.querySelector('#moduleMount'), { childList: true, subtree: true });
}
