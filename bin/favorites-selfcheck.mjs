import assert from 'node:assert/strict';
import test from 'node:test';
import {favoriteKey, favoriteUrl, parseFavorite} from '../src/reyohoho-tweaks/favorites/channels.js';
import {changeFavorite, FAVORITES_KEY, importFavorites, readFavorites} from '../src/reyohoho-tweaks/favorites/storage.js';
import {createStatuses} from '../src/reyohoho-tweaks/favorites/statuses.js';

test('Login, link and platform are normalized before use', () => {
	assert.equal(favoriteKey(parseFavorite('@Same')), 'twitch:same');
	assert.equal(favoriteKey(parseFavorite('https://www.twitch.tv/Same/videos', 'kick')), 'twitch:same');
	assert.equal(favoriteKey(parseFavorite('kick.com/Same')), 'kick:same');
	assert.equal(favoriteKey(parseFavorite('vkplay.live/Same')), 'vkvideo:same');
	assert.equal(favoriteUrl(parseFavorite('https://goodgame.ru/channel/Miker/')), 'https://goodgame.ru/miker');
	assert.equal(favoriteUrl(parseFavorite('www.w.tv/One.Two/?ref=a')), 'https://w.tv/one.two');
	for (const url of ['https://kick.com.example.com/x', 'http://w.tv/test', 'https://user@kick.com/x', 'twitch.tv/videos/12', 'w.tv/..'])
		assert.equal(parseFavorite(url), null);
});

test('Copy previous lists once, preserving independent platform entries and later deletions', () => {
	const pins = ['Same', 'other', '!'];
	const provider = new Map([['addon.trubbel.pinned.channels', pins]]);
	const legacy = JSON.stringify({favoriteChannels: [{login: 'Same'}, {login: 'same', platform: 'kick'}, null]});
	Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {getItem: () => legacy}});
	try {
		const channels = importFavorites(provider);
		assert.deepEqual(channels.map(favoriteKey), ['twitch:same', 'kick:same', 'twitch:other']);
		assert.equal(changeFavorite(provider, parseFavorite('kick.com/Same'), true), false);
		for (const channel of channels) assert.ok(changeFavorite(provider, channel, false));
		assert.deepEqual(importFavorites(provider), []);
		assert.deepEqual(pins, ['Same', 'other', '!']);
		const future = {platform: 'future', login: 'test'};
		provider.set(FAVORITES_KEY, [future]);
		assert.ok(changeFavorite(provider, parseFavorite('same'), true));
		assert.deepEqual(readFavorites(provider.get(FAVORITES_KEY)).map(favoriteKey), ['twitch:same']);
		assert.equal(provider.get(FAVORITES_KEY)[0], future);
	} finally {
		delete globalThis.localStorage;
	}
});

test('Only external login and platform go to RTE, in batches independent of Twitch', async t => {
	const batches = [];
	t.mock.method(globalThis, 'fetch', async (url, init) => {
		assert.equal(url, 'https://ext.rte.net.ru:8443/api/ext/stream-statuses');
		assert.equal(init.credentials, 'omit');
		assert.equal(init.referrerPolicy, 'no-referrer');
		const {channels} = JSON.parse(init.body);
		batches.push(channels);
		return Response.json({channels: channels.map((row, i) => ({...row, live: i === 0, viewers: 0}))});
	});
	let signal;
	const apollo = {client: {query: args => {
		signal = args.context.fetchOptions.signal;
		return new Promise(() => {});
	}}};
	const statuses = createStatuses(apollo, () => {});
	const list = Array.from({length: 51}, (_, i) => ({platform: 'kick', login: 'c' + i, displayName: 'Private'}));
	const task = statuses.refresh([parseFavorite('c0'), ...list]);
	await new Promise(resolve => setImmediate(resolve));
	assert.deepEqual(batches.map(batch => batch.length), [50, 1]);
	assert.deepEqual(batches[0][0], {platform: 'kick', login: 'c0'});
	assert.equal(statuses.get(list[0]).stream.viewersCount, 0);
	assert.equal(statuses.get(list[1]).stream, null);
	await statuses.refresh(list);
	await task;
	assert.ok(signal.aborted);
	assert.equal(batches.length, 2);
	statuses.clear();
	assert.equal(statuses.get(list[0]), undefined);
});

test('A stale result expires without waiting for the next poll', async t => {
	const now = 1800000000000;
	t.mock.timers.enable({apis: ['Date', 'setTimeout'], now});
	const channel = parseFavorite('w.tv/example');
	const statuses = createStatuses(null, () => {});
	const row = {...channel, live: true, stale: true, checkedAt: now / 1000 - 299, avatar: 'https://other.invalid/img'};
	t.mock.method(globalThis, 'fetch', async () => Response.json({channels: [row]}));
	await statuses.refresh([channel]);
	assert.equal(statuses.get(channel).stale, true);
	assert.equal(statuses.get(channel).profileImageURL, undefined);
	t.mock.timers.tick(1000);
	assert.equal(statuses.get(channel).stream, undefined);
	assert.equal(statuses.get(channel).stale, false);
});

test('Import survives a corrupt primary record and a failed first write', t => {
	const provider = new Map([['addon.trubbel.pinned.channels', ['pin']]]);
	const local = {getItem: key => key === 'rte_settings' ? '{' : '{"favoriteChannels":[{"login":"old"}]}'};
	Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: local});
	t.after(() => { delete globalThis.localStorage; });
	t.mock.method(console, 'warn', () => {});
	const write = t.mock.method(provider, 'set', () => { throw new Error('quota exceeded'); });
	const imported = importFavorites(provider);
	assert.deepEqual(imported.map(favoriteKey), ['twitch:old', 'twitch:pin']);
	assert.equal(provider.has(FAVORITES_KEY), false);
	write.mock.restore();
	assert.ok(changeFavorite(provider, parseFavorite('kick.com/new'), true, imported));
	assert.deepEqual(importFavorites(provider).map(favoriteKey), ['twitch:old', 'twitch:pin', 'kick:new']);
});

test('Reject overlong logins before they can invalidate a whole batch', () => {
	for (const [platform, max] of Object.entries({twitch: 25, kick: 25, vkvideo: 64, goodgame: 64, wtv: 64})) {
		for (const length of [max - 1, max]) assert.ok(parseFavorite('a'.repeat(length), platform));
		assert.equal(parseFavorite('a'.repeat(max + 1), platform), null);
	}
});
