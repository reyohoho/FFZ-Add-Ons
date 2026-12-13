import {fetchChannelsInfo} from './api.js';
import {favoriteKey, PLATFORMS} from './channels.js';

const STATUS_URL = 'https://ext.rte.net.ru:8443/api/ext/stream-statuses';
const BATCH_SIZE = 50;
const STALE_LIMIT_MS = 5 * 60 * 1000;

// An explicit stream: null confirms offline. A missing stream means unknown.
function failedStatus(previous) {
	if (!previous) return {};
	const recent = previous.stream !== undefined && Date.now() - previous.checkedAt < STALE_LIMIT_MS;
	return {...previous, stale: recent, stream: recent ? previous.stream : undefined};
}

function externalStatus(channel, row, previous) {
	if (typeof row?.live !== 'boolean') return failedStatus(previous);
	const checkedAt = Number.isSafeInteger(row.checkedAt) ? row.checkedAt * 1000 : null;
	// MSK and NL have separate caches and can answer in different time order.
	if (
		(checkedAt != null && checkedAt < previous?.checkedAt) ||
		(row.stale && (checkedAt == null || Date.now() - checkedAt >= STALE_LIMIT_MS))
	) {
		return failedStatus(previous);
	}
	const avatarHost = PLATFORMS[channel.platform].avatarHost;
	const avatar = typeof row.avatar === 'string' && row.avatar.startsWith(`https://${avatarHost}/`) ? row.avatar : null;
	return {
		displayName: (typeof row.displayName === 'string' && row.displayName) || previous?.displayName || channel.login,
		profileImageURL: avatar || previous?.profileImageURL,
		stale: row.stale === true,
		checkedAt: checkedAt ?? Date.now(),
		stream: row.live
			? {
					viewersCount: Number.isSafeInteger(row.viewers) && row.viewers >= 0 ? row.viewers : null,
					title: typeof row.title === 'string' ? row.title : '',
					game: {displayName: typeof row.category === 'string' ? row.category : ''},
				}
			: null,
	};
}

async function fetchBatch(channels, signal) {
	const controller = new AbortController();
	const abort = () => controller.abort();
	const timeout = setTimeout(abort, 10000);
	signal.addEventListener('abort', abort, {once: true});
	try {
		const response = await fetch(STATUS_URL, {
			method: 'POST',
			headers: {'Content-Type': 'application/json'},
			credentials: 'omit',
			referrerPolicy: 'no-referrer',
			signal: controller.signal,
			body: JSON.stringify({channels: channels.map(({platform, login}) => ({platform, login}))}),
		});
		if (response.ok) {
			const body = await response.json();
			if (Array.isArray(body?.channels))
				return new Map(body.channels.filter(Boolean).map((row) => [favoriteKey(row), row]));
		}
	} catch {
		// Keep channel links usable while the API is unavailable.
	} finally {
		clearTimeout(timeout);
		signal.removeEventListener('abort', abort);
	}
	return new Map();
}

// The sidebar and editor share one in-memory cache and one request per source.
export function createStatuses(apollo, notify) {
	const statuses = new Map();
	const pending = new Map();
	let wanted = new Set();
	let expiryTimer = null;

	function getFavoriteStatus(channel) {
		return statuses.get(favoriteKey(channel))?.status;
	}

	// A cached stale row can arrive with only a second of its five minutes left.
	// Keep one local timer for the next expiry, independent of the network poll.
	function updateExpiry(changed = false) {
		clearTimeout(expiryTimer);
		expiryTimer = null;
		const now = Date.now();
		let next = Infinity;
		for (const entry of statuses.values()) {
			const {status} = entry;
			if (status.stream === undefined) continue;
			const remaining = status.checkedAt + STALE_LIMIT_MS - now;
			if (remaining <= 0) {
				entry.status = {...status, stream: undefined, stale: false};
				changed = true;
			} else if (status.stale) {
				next = Math.min(next, remaining);
			}
		}
		if (next !== Infinity) expiryTimer = setTimeout(updateExpiry, next);
		if (changed) notify();
	}

	function cancelRefresh() {
		clearTimeout(expiryTimer);
		expiryTimer = null;
		for (const job of pending.values()) job.controller.abort();
		pending.clear();
		wanted.clear();
	}

	function clearStatuses() {
		cancelRefresh();
		statuses.clear();
		notify();
	}

	async function refreshExternal(channels, signal) {
		if (!channels.length) return;
		for (let i = 0; i < channels.length && !signal.aborted; i += BATCH_SIZE) {
			const batch = channels.slice(i, i + BATCH_SIZE).filter((channel) => wanted.has(favoriteKey(channel)));
			if (!batch.length) continue;
			const rows = await fetchBatch(batch, signal);
			if (signal.aborted) return;
			for (const channel of batch) {
				const key = favoriteKey(channel);
				if (!wanted.has(key)) continue;
				const status = externalStatus(channel, rows.get(key), getFavoriteStatus(channel));
				statuses.set(key, {status, fetchedAt: Date.now()});
			}
			updateExpiry(true);
		}
	}

	async function refreshTwitch(channels, signal) {
		if (!channels.length) return;
		const info = await fetchChannelsInfo(
			apollo,
			channels.map((c) => c.login),
			signal
		);
		if (signal.aborted) return;
		for (const channel of channels) {
			if (!wanted.has(favoriteKey(channel))) continue;
			const user = Object.hasOwn(info, channel.login) && info[channel.login];
			const status =
				user && user.stream !== undefined ? {...user, checkedAt: Date.now()} : failedStatus(getFavoriteStatus(channel));
			statuses.set(favoriteKey(channel), {status, fetchedAt: Date.now()});
		}
		updateExpiry(true);
	}

	// One in-flight request per source. Edits replace the queued list, so an
	// unresponsive Twitch client cannot delay the next external batch.
	async function enqueue(load, channels) {
		const running = pending.get(load);
		if (!channels.length) {
			running?.controller.abort();
			pending.delete(load);
			return;
		}
		if (running) {
			running.next = channels;
			return;
		}

		const job = {controller: new AbortController(), next: channels};
		pending.set(load, job);
		try {
			while (job.next && !job.controller.signal.aborted) {
				const due = job.next.filter((channel) => {
					const fetchedAt = statuses.get(favoriteKey(channel))?.fetchedAt;
					return fetchedAt == null || Date.now() - fetchedAt >= 30000;
				});
				job.next = null;
				if (due.length) await load(due, job.controller.signal);
			}
		} finally {
			if (pending.get(load) === job) pending.delete(load);
		}
	}

	function refreshStatuses(favorites) {
		wanted = new Set(favorites.map(favoriteKey));
		for (const key of statuses.keys()) {
			if (!wanted.has(key)) statuses.delete(key);
		}
		updateExpiry();
		return Promise.all([
			enqueue(
				refreshTwitch,
				favorites.filter((c) => c.platform === 'twitch')
			),
			enqueue(
				refreshExternal,
				favorites.filter((c) => c.platform !== 'twitch')
			),
		]);
	}

	return {get: getFavoriteStatus, refresh: refreshStatuses, cancel: cancelRefresh, clear: clearStatuses};
}
