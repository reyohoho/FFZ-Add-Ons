#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/reyohoho-emotes-proxy/index.js'), 'utf8');
const calls = [];
const window = { fetch(input, init) { calls.push({ input, init }); return Promise.resolve({ ok: true }); } };
const ctx = vm.createContext({ URL, Request, Headers, window, Addon: class { static register() {} } });
vm.runInContext(source.replace(/^import .*;\r?\n/gm, '') + '\nthis.ProxyAddon = EmotesProxy;', ctx);
const proxy = Object.create(ctx.ProxyAddon.prototype);
Object.assign(proxy, { _proxyBase: 'https://ext.rte.net.ru:8443', _origFetch: null, _bypassCacheUntil: 0,
    isEnabled: () => true, isServiceEnabled: () => true, _ready: Promise.resolve() });

(async () => {
    const direct = 'https://7tv.io/v3/gql?x=a%2Bb&x=2&value=a=b';
    const expected = proxy._proxyBase + '/' + direct;
    assert.equal(proxy.applyProxy(direct), expected);
    assert.equal(proxy.applyProxy(direct, '7tv'), expected);
    assert.equal(proxy.applyProxy('//cdn.7tv.app/emote/1/image.webp', '7tv'), proxy._proxyBase + '/https://cdn.7tv.app/emote/1/image.webp');
    assert.equal(proxy.applyProxy('https://images.example.test/paint.png', '7tv'), proxy._proxyBase + '/https://images.example.test/paint.png', 'explicit paint URLs retain their proxy behavior');
    assert.equal(proxy._isApiHost('https://cdn.7tv.app/image.webp?ref=7tv.io'), false, 'cache bypass inspects the actual API hostname');
    for (const url of [
        'https://ext.rte.net.ru/https://starege.rte.net.ru/https://7tv.io/v3/gql?x=1',
        'https://starege.rte.net.ru/https://7tv.io/v3/gql?x=1',
        'https://ext.rte.net.ru:8443/https://7tv.io/v3/gql?x=1',
        'https://proxy2.rte.net.ru/https://cdn.7tv.app/image.webp',
        'https://example.invalid/?next=https://7tv.io/v3/gql',
        'https://7tv.io.example.invalid/v3/gql',
        'https://not7tv.io/v3/gql',
        'https://7tv.io@example.invalid/v3/gql',
        'wss://7tv.io/socket', '/relative/7tv.io', 'not a URL'
    ]) {
        assert.equal(proxy._detectService(url), null, url);
        assert.equal(proxy.applyProxy(url), url);
        if (!proxy._parseProxyTarget(url)) assert.equal(proxy.applyProxy(url, '7tv'), url, 'explicit service must not double-proxy or wrap non-HTTP targets');
    }
    assert.equal(proxy._detectService('https://cdn.7tv.app/emote/1'), '7tv');
    assert.equal(proxy._detectService('https://api.betterttv.net/3/cached/users/twitch/1'), 'bttv');
    assert.equal(proxy._detectService('https://api.frankerfacez.com/v1/room/fixture'), 'ffz');
    proxy._installFetchInterceptor();
    await window.fetch(direct);
    assert.equal(calls.at(-1).input, expected, 'global fetch and explicit proxy agree');
    for (const input of [expected, 'https://starege.rte.net.ru/https://7tv.io/v3/gql', new Request(expected)]) {
        const init = { cache: 'no-store' };
        await window.fetch(input, init);
        assert.equal(calls.at(-1).input, input, 'already proxied input is passed through unchanged, including Request identity');
        assert.equal(calls.at(-1).init, init);
    }
    await window.fetch(new Request(direct, { method: 'POST', headers: { 'X-Fixture': 'yes' } }));
    assert.equal(calls.at(-1).input.url, expected);
    assert.equal(calls.at(-1).input.method, 'POST');
    assert.equal(calls.at(-1).input.headers.get('X-Fixture'), 'yes');
    proxy.isServiceEnabled = () => false;
    await window.fetch(direct);
    assert.equal(calls.at(-1).input, direct, 'disabled service remains direct');
    console.log('emotes-proxy-selfcheck: ok (single wrapping, legacy/current mirrors, exact host boundaries, queries, Request and settings)');
})().catch(error => { console.error(error); process.exitCode = 1; });
