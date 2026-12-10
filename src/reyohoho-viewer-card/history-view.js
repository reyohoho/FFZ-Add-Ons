export default class MessageHistoryView {
  constructor({title, note, empty, latest, older, loading, retry, loadOlder, renderMessage}) {
    this.loadOlder = loadOlder;
    this.logLabels = {older, loading, retry};
    this.logState = {hasMore: false, loading: false, error: false};
    this.renderMessage = renderMessage;
    this.emptyText = empty;
    this.rows = new Map();
    this.following = true;
    this.frame = null;

    this.element = document.createElement('details');
    this.element.className = 'rte-message-history';
    this.element.open = true;
    const header = document.createElement('summary');
    header.className = 'rte-message-history-header';
    const heading = document.createElement('span');
    heading.textContent = title;
    this.count = document.createElement('span');
    this.count.className = 'rte-message-history-count';
    header.append(heading, this.count);

    const description = document.createElement('p');
    description.className = 'rte-message-history-note';
    description.textContent = note;
    this.description = description;
    this.list = document.createElement('div');
    this.list.className = 'rte-message-history-list';
    this.list.tabIndex = 0;
    this.list.setAttribute('role', 'region');
    this.list.setAttribute('aria-label', title);
    this.older = document.createElement('button');
    this.older.type = 'button';
    this.older.className = 'rte-message-history-older';
    this.older.hidden = true;
    this.older.addEventListener('click', () => this.loadOlder?.());
    this.content = document.createElement('div');
    this.list.append(this.older, this.content);
    this.jump = document.createElement('button');
    this.jump.type = 'button';
    this.jump.className = 'rte-message-history-latest';
    this.jump.textContent = latest;
    this.jump.hidden = true;
    this.jump.addEventListener('click', () => {
      this.following = true;
      this.scrollToLatest();
      this.list.focus();
    });
    this.list.addEventListener('scroll', () => {
      this.following = this.list.scrollHeight - this.list.clientHeight - this.list.scrollTop < 24;
      this.jump.hidden = this.following;
      if (this.list.scrollTop < 24 && this.logState.hasMore && !this.logState.loading && !this.logState.error) {
        this.loadOlder?.();
      }
    });
    this.element.addEventListener('toggle', () => {
      if (this.element.open && this.following) this.scheduleScroll();
    });
    this.element.append(header, description, this.list, this.jump);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.following) this.scheduleScroll();
      });
      this.resizeObserver.observe(this.content);
    }
  }

  setLogState(state) {
    this.logState = state;
    this.older.hidden = !state.loading && !state.hasMore && !state.error;
    this.older.disabled = state.loading;
    this.older.textContent = state.error
      ? this.logLabels.retry
      : state.loading
        ? this.logLabels.loading
        : this.logLabels.older;
    this.list.setAttribute('aria-busy', String(state.loading));
  }

  update(messages) {
    messages = messages.filter(({hidden}) => !hidden);
    const previous = [...this.rows.values()];
    if (previous.length && previous.length === messages.length && previous.every((row, i) => row.entry === messages[i]))
      return;
    const top = this.list.scrollTop;
    const anchor = this.following
      ? null
      : previous.find(({element}) => element.getBoundingClientRect().bottom > this.list.getBoundingClientRect().top);
    const anchorTop = anchor?.element.getBoundingClientRect().top;
    const fragment = document.createDocumentFragment();
    const next = new Map();
    let previousDay = null;
    for (const entry of messages) {
      const date = new Date(entry.timestamp);
      const day = date.toLocaleDateString();
      let row = this.rows.get(entry.message.id);
      if (!row || row.entry !== entry) {
        const element = document.createElement('div');
        element.className = 'rte-message-history-row';
        const divider = document.createElement('div');
        divider.className = 'rte-message-history-date';
        divider.textContent = date.toLocaleDateString(undefined, {year: 'numeric', month: 'short', day: 'numeric'});
        const line = document.createElement('div');
        line.className = 'rte-message-history-line';
        const time = document.createElement('time');
        time.dateTime = date.toISOString();
        time.title = date.toLocaleString();
        time.textContent = date.toLocaleTimeString(undefined, {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        });
        const message = this.renderMessage(entry);
        message.classList.add('rte-message-history-message');
        if (entry.deleted) message.classList.add('rte-chat-line-deleted');
        message
          .querySelectorAll('.chat-line__timestamp, .chat-line__mod-icons, .rte-copypasta-icon-wrapper')
          .forEach((node) => node.remove());
        line.append(time, message);
        element.append(divider, line);
        row = {entry, element, divider};
      }
      row.divider.hidden = previousDay === day;
      previousDay = day;
      next.set(entry.message.id, row);
      fragment.appendChild(row.element);
    }
    if (!messages.length) {
      const empty = document.createElement('p');
      empty.className = 'rte-message-history-empty';
      empty.textContent = this.emptyText;
      fragment.appendChild(empty);
    }
    this.rows = next;
    this.content.replaceChildren(fragment);
    this.count.textContent = String(messages.length);
    if (this.following) this.scheduleScroll();
    else {
      this.list.scrollTop = top;
      if (anchor?.element.isConnected) this.list.scrollTop += anchor.element.getBoundingClientRect().top - anchorTop;
    }
  }

  scheduleScroll() {
    if (this.frame != null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (this.following) this.scrollToLatest();
    });
  }

  scrollToLatest() {
    this.list.scrollTop = this.list.scrollHeight;
    this.jump.hidden = true;
  }

  destroy() {
    if (this.frame != null) cancelAnimationFrame(this.frame);
    this.resizeObserver?.disconnect();
    this.rows.clear();
    this.element.remove();
  }
}
