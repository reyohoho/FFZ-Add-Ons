import gql from 'graphql-tag';

const FAVORITES_INFO_QUERY = gql`
	query RTEFavoriteChannelsInfo($logins: [String!]) {
		users(logins: $logins) {
			id
			login
			displayName
			profileImageURL(width: 70)
			stream {
				id
				type
				title
				viewersCount
				game {
					displayName
				}
			}
		}
	}
`;

export async function fetchChannelsInfo(apollo, logins, signal) {
	if (!Array.isArray(logins) || logins.length === 0) return {};
	for (let attempt = 0; attempt < 3; attempt++) {
		if (signal?.aborted) return {};
		const controller = new AbortController();
		const abort = () => controller.abort();
		signal?.addEventListener('abort', abort, {once: true});
		const timeout = setTimeout(abort, 4000);
		try {
			// Apollo can hang before its network link is ready; cancellation must settle our promise too.
			const cancelled = new Promise((_, reject) => {
				controller.signal.addEventListener('abort', () => reject(new Error('Twitch channel info timed out')), {
					once: true,
				});
			});
			const {data} = await Promise.race([
				apollo.client.query({
					query: FAVORITES_INFO_QUERY,
					variables: {logins},
					fetchPolicy: 'network-only',
					context: {queryDeduplication: false, fetchOptions: {signal: controller.signal}},
				}),
				cancelled,
			]);
			if (!Array.isArray(data?.users)) throw new Error('Missing Twitch channel info');
			const map = {};
			for (const user of data.users) {
				if (user?.login == null) continue;
				map[user.login.toLowerCase()] = user;
			}
			return map;
		} catch (error) {
			if (signal?.aborted) return {};
			if (attempt === 2) console.warn('RTE: Twitch channel info unavailable after retries', error);
		} finally {
			clearTimeout(timeout);
			signal?.removeEventListener('abort', abort);
		}
		if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
	}
	return {};
}
