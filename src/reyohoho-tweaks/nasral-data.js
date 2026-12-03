// Fixed deadline from nasral.pro's project.config; no extra API polling.
export const NASRAL_ENDS_AT = Date.parse('2026-12-13T18:00:00+03:00');

export function isNasralActive(now = Date.now()) {
	return now < NASRAL_ENDS_AT;
}

const HOSTS = {
	twitch: ['twitch.tv', 'www.twitch.tv'],
	kick: ['kick.com', 'www.kick.com'],
	vk: ['vk.com', 'www.vk.com', 'live.vkvideo.ru', 'vkvideo.ru'],
};

export function parseParticipants(data) {
	if (!Array.isArray(data?.streamers)) throw new Error('Invalid NASRAL streams response');
	const participants = new Map();
	for (const entry of data.streamers) {
		if (!entry || !Object.hasOwn(HOSTS, entry.main_platform)) continue;
		const platform = entry.main_platform;
		try {
			const url = new URL(entry[`${platform}_stream_link`]);
			if (
				url.protocol !== 'https:' ||
				url.username ||
				url.password ||
				url.port ||
				!HOSTS[platform].includes(url.hostname)
			)
				continue;
			const login = url.pathname.slice(1).replace(/\/$/, '').toLowerCase();
			if (!login || (platform === 'twitch' && !/^[a-z0-9_]{1,25}$/.test(login))) continue;
			const viewers = Number(entry.online_count);
			const countKnown =
				entry.online_count_known !== false &&
				entry.online_count != null &&
				Number.isFinite(viewers) &&
				viewers >= 0 &&
				(viewers > 0 || entry.online_count_known === true);
			let avatar;
			try {
				const image = new URL(entry.avatar_url);
				if (
					image.protocol === 'https:' &&
					image.hostname === 'files.kick.com' &&
					!image.username &&
					!image.password &&
					!image.port
				)
					avatar = image.href;
			} catch (_) {
				/* Missing or invalid metadata must not hide the participant. */
			}
			participants.set(`${platform}:${login}`, {
				login,
				displayName: typeof entry.username === 'string' ? entry.username : login,
				avatar,
				platform: { twitch: 'Twitch', kick: 'Kick', vk: 'VK' }[platform],
				url: platform === 'twitch' ? null : url.href,
				stream:
					entry.is_online === 1 || entry.is_online === true || entry.is_online === '1'
						? {
								viewersCount: countKnown ? viewers : null,
								title: typeof entry.stream_title === 'string' ? entry.stream_title : '',
								game: { displayName: typeof entry.game_name === 'string' ? entry.game_name : '' },
							}
						: null,
			});
		} catch (_) {
			// A malformed participant must not prevent the rest of the list from loading.
		}
	}
	return [...participants.values()];
}

export function sortParticipants(participants) {
	return participants.sort(
		(a, b) =>
			Number(b.status?.stream != null) - Number(a.status?.stream != null) ||
			(b.status?.stream?.viewersCount || 0) - (a.status?.stream?.viewersCount || 0),
	);
}
