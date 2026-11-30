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
			participants.set(`${platform}:${login}`, {
				login,
				displayName: typeof entry.username === 'string' ? entry.username : login,
				platform: {twitch: 'Twitch', kick: 'Kick', vk: 'VK'}[platform],
				url: platform === 'twitch' ? null : url.href,
				stream:
					entry.is_online === 1 || entry.is_online === true || entry.is_online === '1'
						? {viewersCount: Number.isFinite(viewers) && viewers >= 0 ? viewers : 0}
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
      (b.status?.stream?.viewersCount || 0) - (a.status?.stream?.viewersCount || 0)
	);
}

export async function fetchKickInfo(participants, proxy, signal) {
	const statuses = {};
	await Promise.all(participants.filter(p => p.platform === 'Kick').map(async participant => {
		try {
			const response = await fetch(`${proxy}https://kick.com/api/v2/channels/${encodeURIComponent(participant.login)}`, {signal, credentials: 'omit'});
			if (!response.ok) return;
			const data = await response.json();
			if (!data || typeof data.slug !== 'string' || data.slug.toLowerCase() !== participant.login) return;
			const live = data.livestream;
			const viewers = Number(live?.viewer_count);
			const status = {stream: live?.is_live === true ? {
				viewersCount: Number.isFinite(viewers) && viewers >= 0 ? viewers : 0,
				title: typeof live.session_title === 'string' ? live.session_title : '',
				game: {displayName: typeof live.categories?.[0]?.name === 'string' ? live.categories[0].name : 'Kick'},
			} : null};
			try {
				const url = new URL(data.user?.profile_pic);
				if (url.protocol === 'https:' && url.hostname === 'files.kick.com' && !url.username && !url.password && !url.port)
					status.profileImageURL = url.href;
			} catch (_) { /* Keep the live status even when no avatar is available. */ }
			statuses[participant.login] = status;
		} catch (_) {
			// Fall back to Eventlab status and an initial if Kick is unavailable.
		}
	}));
	return statuses;
}
