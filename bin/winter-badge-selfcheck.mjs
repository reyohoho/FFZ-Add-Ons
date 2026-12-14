import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const load = name => readFile(new URL(`../src/reyohoho-emotes-proxy/${name}.js`, import.meta.url), 'utf8');
const window = new EventTarget(), document = new EventTarget();
let now = Date.parse('2026-12-14T00:00:00+03:00');
const ctx = vm.createContext({
	window, document, Date: {parse: Date.parse, now: () => now}, setTimeout, clearTimeout,
	Addon: class { static register() {} }
});
const winter = vm.runInContext(`(() => {
	${(await load('winter')).replaceAll('export ', '')}
	return {getOption, options, choose, subscribe, isDefaultBadge};
})()`, ctx);
ctx.winter = winter;
const ProxyAddon = vm.runInContext((await load('index')).replace(/^import .*;\r?\n/gm, '') + '\nEmotesProxy', ctx);
const defs = new Map(), user = {addBadge() {}, removeAllBadges() {}};
const proxy = Object.assign(Object.create(ProxyAddon.prototype), {
	enabled: true, settings: {add() {}, get: () => true},
	chat: {addTokenizer() {}, getUser: () => user, iterateUsers: () => [user]},
	badges: {loadBadgeData: (id, def) => defs.set(id, def), buildBadgeCSS() {}, removeBadge: id => defs.delete(id)},
	_defaultBadgeUrls: new Map(), _badgeUrlToId: new Map(), _userBadgeIds: new Map(), _badgeIdCounter: 0,
	_lasqamons: {enable() {}}, resolve() {}, emit() {}, _installFetchInterceptor() {},
	_registerCurrentUser() {}, _startBadgeRefresh() {}, _preloadPaints() {}
});
proxy.onEnable();
try {
	const root = 'https://ext.rte.net.ru:8443/';
	const original = root + 'badge.webp?v=42', custom = root + 'https://storage.yandexcloud.net/rte/custom_badges/2.png?v=7';
	const staff = {key: 'staff', slot: 69, title: 'ReYohoho Staff'}, main = {key: 'main', slot: 70, title: 'ReYohoho'};
	const staffId = proxy._ensureBadgeDef(staff, original);
	const mainId = proxy._ensureBadgeDef(main, original);
	const customId = proxy._ensureBadgeDef(main, custom);
	assert.equal(proxy.getWinterBadges().id, 'frost');
	for (const {id, url} of winter.options) {
		proxy.chooseWinterBadge(id);
		assert.equal(proxy._ensureBadgeDef(main, original), mainId);
		assert.equal(defs.get(mainId).image, url);
		assert.equal(defs.get(mainId).urls[4], url);
		assert.equal(defs.get(staffId).image, original);
		assert.equal(defs.get(customId).image, custom);
		assert.equal(defs.size, 3);
	}
	now = Date.parse('2027-01-15T00:00:00+03:00');
	document.dispatchEvent(new Event('visibilitychange'));
	assert.equal(proxy.getWinterBadges(), null);
	assert.equal(defs.get(mainId).image, original);
	console.log('FFZ winter badge, staff, custom, stable IDs and deadline OK');
} finally {
	proxy._stopWinter();
}
