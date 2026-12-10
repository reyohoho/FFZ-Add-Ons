const MESSAGE_LIMIT = 1000;

// shortcut: session history is bounded to 1000 messages in the current channel; use a data store if persistent logs are needed.
export default class MessageHistory {
  constructor() {
    this.channelId = null;
    this.messages = new Map();
  }

  setChannel(channelId) {
    const next = channelId ? String(channelId) : null;
    if (this.channelId === next) return false;
    this.channelId = next;
    this.messages.clear();
    return true;
  }

  add(element, message) {
    if (!this.channelId || !message?.id || !(message.user?.userID ?? message.user?.id)) return false;
    const timestamp = new Date(message.timestamp ?? NaN).getTime();
    let previous = this.messages.get(message.id);
    if (!previous && message.nonce) {
      for (const [id, entry] of this.messages) {
        if (
          entry.message.nonce !== message.nonce ||
          String(entry.message.user.userID ?? entry.message.user.id) !== String(message.user.userID ?? message.user.id)
        )
          continue;
        previous = entry;
        this.messages.delete(id);
        break;
      }
    }
    const snapshot = element?.cloneNode(true) ?? previous?.element ?? null;
    if (previous?.deleted) snapshot?.classList.add('rte-chat-line-deleted');
    this.messages.set(message.id, {
      ...previous,
      message,
      element: snapshot,
      timestamp: Number.isFinite(timestamp) ? timestamp : (previous?.timestamp ?? Date.now()),
    });
    if (this.messages.size > MESSAGE_LIMIT) this.messages.delete(this.messages.keys().next().value);
    return true;
  }

  get(userId = null, login = null, includeHidden = false) {
    return [...this.messages.values()]
      .filter(({hidden}) => includeHidden || !hidden)
      .filter(({message}) =>
        userId
          ? String(message.user.userID ?? message.user.id) === String(userId)
          : login
            ? (message.user.userLogin ?? message.user.login)?.toLowerCase() === login.toLowerCase()
            : true
      )
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  moderate(login, messageId, hide) {
    return moderateMessages(this.messages, login, messageId, hide);
  }
}

export function moderateMessages(messages, login, messageId, hide) {
  if (!login && !messageId) return false;
  let changed = false;
  for (const [id, entry] of messages) {
    const userLogin = entry.message.user.userLogin ?? entry.message.user.login;
    if (messageId ? id !== messageId : userLogin?.toLowerCase() !== login?.toLowerCase()) continue;
    const element = entry.element?.cloneNode(true) ?? null;
    element?.classList.add('rte-chat-line-deleted');
    element?.querySelectorAll('.chat-card').forEach((card) => card.remove());
    messages.set(id, {...entry, element, deleted: true, hidden: entry.hidden || hide});
    changed = true;
  }
  return changed;
}
