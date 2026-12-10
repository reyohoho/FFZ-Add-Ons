import gql from 'graphql-tag';
import {moderateMessages} from './message-history.js';

const ACCESS_QUERY = gql`
  query RTEHistoryAccess($channelID: ID!, $login: String!) {
    targetUser: user(login: $login) {
      id
    }
    currentUser {
      id
    }
    channel(id: $channelID) {
      moderationSettings {
        canAccessViewerCardModLogs
      }
    }
  }
`;

const MESSAGES_QUERY = gql`
  query RTEHistoryMessages($channelID: ID!, $senderID: ID!, $cursor: Cursor) {
    viewerCardModLogs(channelID: $channelID, targetID: $senderID) {
      messages(first: 50, after: $cursor) {
        ... on ViewerCardModLogsMessagesError {
          code
        }
        ... on ViewerCardModLogsMessagesConnection {
          pageInfo {
            hasNextPage
          }
          edges {
            cursor
            node {
              ... on ViewerCardModLogsChatMessage {
                id
                sentAt
                sender {
                  id
                  login
                  displayName
                  chatColor
                  displayBadges(channelID: $channelID) {
                    setID
                    version
                  }
                }
                content {
                  text
                  fragments {
                    text
                    content {
                      ... on Emote {
                        id
                      }
                    }
                  }
                }
              }
              ... on ViewerCardModLogsCaughtMessage {
                id
                sentAt
                sender {
                  id
                  login
                  displayName
                  chatColor
                  displayBadges(channelID: $channelID) {
                    setID
                    version
                  }
                }
                content {
                  text
                  fragments {
                    text
                    content {
                      ... on Emote {
                        id
                      }
                    }
                  }
                }
              }
              ... on ViewerCardModLogsModActionsMessage {
                timestamp
                content {
                  fallbackString
                  localizedStringFragments {
                    token {
                      ... on ModActionsLocalizedTextToken {
                        text
                      }
                      ... on User {
                        displayName
                        login
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

export function parseLogMessage(node, cursor) {
  if (node?.timestamp && typeof node.content?.fallbackString === 'string') {
    const timestamp = Date.parse(node.timestamp);
    if (!Number.isFinite(timestamp) || !cursor) return null;
    const text =
      node.content.localizedStringFragments
        ?.map(({token}) => token?.text ?? token?.displayName ?? token?.login ?? '')
        .join('') || node.content.fallbackString;
    return {
      id: `moderation:${cursor}`,
      timestamp,
      user: {userID: 'rte-system', userLogin: '', userDisplayName: 'Twitch'},
      messageBody: text,
      messageParts: [{content: text}],
      system: true,
    };
  }
  if (!node?.id || !node.sender?.id || typeof node.content?.text !== 'string') return null;
  const timestamp = Date.parse(node.sentAt);
  if (!Number.isFinite(timestamp)) return null;
  return {
    id: node.id,
    timestamp,
    user: {
      userID: node.sender.id,
      userLogin: node.sender.login,
      userDisplayName: node.sender.displayName,
      color: node.sender.chatColor,
    },
    badges: Object.fromEntries((node.sender.displayBadges ?? []).map(({setID, version}) => [setID, version])),
    messageBody: node.content.text,
    messageParts: node.content.fragments?.length
      ? node.content.fragments.map(({text, content}) => ({
          content: content?.id ? {alt: text, emoteID: content.id, images: {sources: {}}} : text,
        }))
      : [{content: node.content.text}],
  };
}

// Uses Twitch's authenticated client; the server, not the extension, grants access to logs.
export default class MessageLogs {
  constructor(query, channelID, senderID, login) {
    this.login = login;
    this.query = query;
    this.channelID = channelID;
    this.senderID = senderID;
    this.cursor = null;
    this.allowed = null;
    this.hasMore = true;
    this.loading = false;
    this.closed = false;
    this.messages = new Map();
    this.abortController = new AbortController();
  }

  async request(query, variables) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    this.abortController.signal.addEventListener('abort', abort, {once: true});
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Message logs request timed out'));
      }, 15000);
    });
    try {
      return await Promise.race([
        this.query(query, variables, {
          fetchPolicy: 'no-cache',
          context: {queryDeduplication: false, fetchOptions: {signal: controller.signal}},
        }),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
      this.abortController.signal.removeEventListener('abort', abort);
    }
  }

  async load() {
    if (this.closed || this.loading || !this.hasMore) return false;
    this.loading = true;
    try {
      if (this.allowed == null) {
        const {data, errors} = await this.request(ACCESS_QUERY, {channelID: this.channelID, login: this.login});
        if (errors?.length || !data) throw new Error('Message logs access check failed');
        this.senderID ??= data.targetUser?.id;
        this.allowed =
          !!this.senderID &&
          (!!data.channel?.moderationSettings?.canAccessViewerCardModLogs ||
            String(data.currentUser?.id) === String(this.senderID));
      }
      if (this.closed) return false;
      if (!this.allowed) {
        this.hasMore = false;
        return false;
      }
      const {data, errors} = await this.request(MESSAGES_QUERY, {
        channelID: this.channelID,
        senderID: this.senderID,
        cursor: this.cursor,
      });
      if (this.closed) return false;
      const page = data?.viewerCardModLogs?.messages;
      if (errors?.length || page?.code || !Array.isArray(page?.edges)) throw new Error('Message logs unavailable');
      for (const {node, cursor} of page.edges) {
        const message = parseLogMessage(node, cursor);
        if (message)
          this.messages.set(message.id, {
            ...this.messages.get(message.id),
            message,
            timestamp: message.timestamp,
            element: null,
          });
      }
      const cursor = page.edges.at(-1)?.cursor;
      this.hasMore = !!page.pageInfo?.hasNextPage && !!cursor && cursor !== this.cursor;
      this.cursor = cursor;
      return true;
    } finally {
      this.loading = false;
    }
  }

  moderate(login, messageId, hide) {
    return moderateMessages(this.messages, login, messageId, hide);
  }

  merge(local) {
    const messages = new Map(this.messages);
    for (const entry of local) {
      if (!messages.get(entry.message.id)?.hidden) messages.set(entry.message.id, entry);
    }
    return [...messages.values()].filter(({hidden}) => !hidden).sort((a, b) => a.timestamp - b.timestamp);
  }

  close() {
    this.closed = true;
    this.abortController.abort();
    this.messages.clear();
  }
}
