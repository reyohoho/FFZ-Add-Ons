import {favoriteKey, normalizeChannel} from './channels.js';

export const FAVORITES_KEY = 'addon.reyohoho-tweaks.favorite-channels';

export function readFavorites(entries) {
	const channels = new Map();
	if (Array.isArray(entries)) {
		for (const entry of entries) {
			const channel = entry && normalizeChannel(entry);
			if (!channel) continue;
			const key = favoriteKey(channel);
			if (channels.has(key)) continue;
			const {displayName, avatar} = entry;
			channels.set(key, {
				...channel,
				displayName: typeof displayName === 'string' && displayName ? displayName : channel.login,
				avatar: channel.platform === 'twitch' && typeof avatar === 'string' &&
					avatar.startsWith('https://static-cdn.jtvnw.net/') ? avatar : null
			});
		}
	}
	return [...channels.values()];
}

// A stored [] means the user emptied the list. Never repopulate it or write to the original lists.
export function importFavorites(provider) {
	if (provider.has(FAVORITES_KEY)) return readFavorites(provider.get(FAVORITES_KEY));
	let legacy = [];
	for (const key of ['rte_settings', 'rte_rte_settings']) {
		try {
			const list = JSON.parse(localStorage.getItem(key))?.favoriteChannels;
			if (Array.isArray(list)) {
				legacy = list;
				break;
			}
		} catch {
			// A corrupt record must not prevent importing the other copy.
		}
	}
	const pins = provider.get('addon.trubbel.pinned.channels');
	const channels = readFavorites([
		...legacy,
		...(Array.isArray(pins) ? pins.map(login => ({login})) : [])
	]);
	if (channels.length) {
		try {
			provider.set(FAVORITES_KEY, channels);
		} catch (error) {
			// Leave the originals intact. The first successful edit can still save the full list.
			console.warn('RTE: could not save imported favorites', error);
		}
	}
	return channels;
}

export function changeFavorite(provider, entry, add, imported = []) {
	const channel = normalizeChannel(entry);
	if (!channel) return false;
	const key = favoriteKey(channel);
	const saved = provider.get(FAVORITES_KEY) ?? imported;
	const list = Array.isArray(saved) ? saved : [];
	const without = list.filter(item => {
		const valid = item && normalizeChannel(item);
		return !valid || favoriteKey(valid) !== key;
	});
	const exists = without.length !== list.length;
	if (add === exists) return false;
	provider.set(FAVORITES_KEY, add ? [...list, channel] : without);
	return true;
}
