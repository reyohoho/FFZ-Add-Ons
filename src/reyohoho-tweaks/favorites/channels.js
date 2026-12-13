const dottedLogin = /^(?!\.{1,2}$)[a-z0-9_.-]{1,64}$/;

export const PLATFORMS = {
	twitch: {label: 'Twitch', host: 'twitch.tv', login: /^[a-z0-9_]{1,25}$/},
	vkvideo: {label: 'VK Live', host: 'live.vkvideo.ru', avatarHost: 'images.live.vkvideo.ru', login: dottedLogin},
	kick: {label: 'Kick', host: 'kick.com', avatarHost: 'files.kick.com', login: /^[a-z0-9_-]{1,25}$/},
	goodgame: {label: 'GoodGame', host: 'goodgame.ru', avatarHost: 'static.goodgame.ru', login: dottedLogin},
	wtv: {label: 'W.TV', host: 'w.tv', avatarHost: 'files.w.tv', login: dottedLogin},
};

const hosts = new Map([
	...Object.entries(PLATFORMS).map(([platform, {host}]) => [host, platform]),
	['m.twitch.tv', 'twitch'],
	['vkplay.live', 'vkvideo'],
]);

// Older favorites have no platform and always refer to Twitch.
export function normalizeChannel({login, platform = 'twitch'} = {}) {
	if (typeof platform !== 'string' || !Object.hasOwn(PLATFORMS, platform) || typeof login !== 'string') return null;
	login = login.trim().toLowerCase();
	return PLATFORMS[platform].login.test(login) ? {platform, login} : null;
}

export function parseFavorite(input, platform = 'twitch') {
	const value = input.trim();
	if (!value.includes('/')) return normalizeChannel({platform, login: value.replace(/^@/, '')});
	try {
		const url = new URL(value.includes('://') ? value : `https://${value}`);
		const detected = hosts.get(url.hostname.replace(/^www\./, ''));
		if (!detected || url.protocol !== 'https:' || url.username || url.password || url.port) return null;
		let login = url.pathname.slice(1).replace(/\/$/, '');
		if (detected === 'twitch') {
			const tab = login.match(/^([a-z0-9_]+)\/(?:videos|about|schedule|clips|collections|clip\/[a-z0-9_-]+)$/i);
			if (tab) login = tab[1];
			if (/^(?:directory|videos|settings|search|downloads|subscriptions|popout|moderator)$/i.test(login)) return null;
		}
		if (detected === 'goodgame') login = login.replace(/^channel\//i, '');
		return normalizeChannel({platform: detected, login});
	} catch {
		return null;
	}
}

export function favoriteKey({login, platform = 'twitch'}) {
	return `${platform}:${login}`;
}

export function favoriteUrl({login, platform = 'twitch'}) {
	return `https://${PLATFORMS[platform].host}/${login}`;
}
