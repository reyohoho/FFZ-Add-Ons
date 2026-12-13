import assert from 'node:assert/strict';
import test from 'node:test';
import SidebarPreview from '../src/reyohoho-tweaks/sidebar-preview.js';

function setup(t) {
	globalThis.MutationObserver = class { disconnect() {} };
	globalThis.cancelAnimationFrame = () => {};
	t.after(() => {
		delete globalThis.MutationObserver;
		delete globalThis.cancelAnimationFrame;
	});
	return new SidebarPreview({});
}

test('Replacing a hovered friend link without mouseout closes its preview', t => {
	const preview = setup(t);
	preview.anchor = {isConnected: false};
	const remove = t.mock.fn();
	preview.tooltip = {remove};
	preview.checkTooltips([]);
	assert.equal(remove.mock.callCount(), 1);
	assert.equal(preview.anchor, null);
});

test('Dropping an unready player prevents a late autoplay on the previous channel', t => {
	const preview = setup(t);
	const remove = t.mock.fn();
	preview.videoLayer = {remove};
	preview.hideVideo();
	assert.equal(remove.mock.callCount(), 1);
	assert.equal(preview.videoLayer, null);
});

test('An initialized player is reused and a late Playing message is paused again', t => {
	const preview = setup(t);
	const commands = [];
	const source = {postMessage: message => commands.push(message.eventName)};
	preview.videoLayer = {firstChild: {contentWindow: source}, classList: {remove() {}, contains() {}, toggle() {}}};
	preview.videoLogin = 'example';
	const data = {namespace: 'twitch-embed-player-proxy', eventName: 'UPDATE_STATE',
		params: {playback: 'Playing', channelName: 'example', qualitiesAvailable: null}};
	const message = {source, origin: 'https://player.twitch.tv', data};
	preview.handlePlayerMessage(message);
	preview.hideVideo();
	assert.equal(preview.videoLayer.hidden, true);
	preview.handlePlayerMessage({...message, source: {}});
	preview.handlePlayerMessage(message);
	assert.deepEqual(commands, [2, 2]);
});
