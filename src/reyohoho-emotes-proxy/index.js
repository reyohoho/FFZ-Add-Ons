import LasqamonBadges from './lasqamon';
import * as winter from './winter';

const STAREGE_DOMAINS = [
	'https://ext.rte.net.ru:8443'
];

const SERVICE_HOSTS = {
	'7tv': ['7tv.io', '7tv.app', 'cdn.7tv.app'],
	'bttv': ['api.betterttv.net', 'cdn.betterttv.net'],
	'ffz': ['cdn.frankerfacez.com', 'cdn2.frankerfacez.com', 'api.frankerfacez.com', 'api2.frankerfacez.com'],
};

// WebSocket paths exposed by the RTE mirror per service. When a service has
// no entry here the proxy will not attempt to wrap its socket traffic.
const SERVICE_WS_PATHS = {
	'7tv': '/7tv-proxy',
};

const API_HOSTS = new Set([
	'7tv.io',
	'api.betterttv.net',
	'api.frankerfacez.com',
	'api2.frankerfacez.com',
]);

const SETTING_PREFIX = 'addon.reyohoho-emotes-proxy';
const BADGE_PROVIDER = 'addon.reyohoho-emotes-proxy';
const BADGE_REFRESH_INTERVAL = 5 * 60 * 1000;
const PAINT_CACHE_TTL = 5 * 60 * 1000;

// RTE backend exposes one endpoint per badge "kind". The order here also
// controls visual ordering in chat: lower `slot` numbers render to the
// left, so staff badges sit just before regular ReYohoho badges. Both
// kinds use the same provider so a single refresh-cycle can wipe and
// re-apply them atomically without leaving stale entries behind.
const BADGE_KINDS = [
	{key: 'staff', path: '/api/staff-users', title: 'ReYohoho Staff', slot: 69},
	{key: 'main', path: '/api/badge-users', title: 'ReYohoho', slot: 70}
];

class EmotesProxy extends Addon {
	constructor(...args) {
		super(...args);

		this.inject('settings');
		this.inject('i18n');
		this.inject('chat');
		this.inject('chat.badges');

		this._proxyBase = null;
		this._origFetch = null;
		this._bypassCacheUntil = 0;

		// `${kind}:${url}` -> badgeId for badges currently registered with FFZ.
		// Keying by kind keeps the staff and main definitions distinct even if
		// they ever happen to share an image URL (different titles/slots).
		this._badgeUrlToId = new Map();
		this._defaultBadgeUrls = new Map();
		// userId -> Set<badgeId>. A user can carry multiple ReYohoho badges
		// at once (e.g. supporter + staff), so we track them as a set.
		this._userBadgeIds = new Map();
		// Monotonic counter so refreshing the list never reuses a stale badge id.
		this._badgeIdCounter = 0;
		this._badgeRefreshTimer = null;
		this._badgeRefreshInFlight = null;

		this._lasqamons = new LasqamonBadges(this);

		this._paintDefs = new Map();
		this._userPaintCache = new Map();
		this._paintPending = new Set();
		this._paintSheet = null;

		// Install the fetch interceptor and kick off the fastest-domain probe
		// as early as possible, so 7TV/BTTV/FFZ addons loading in parallel do
		// not miss the proxy for their initial API and CDN image requests.
		this._readyResolve = null;
		this._ready = new Promise(resolve => { this._readyResolve = resolve; });

		this._installFetchInterceptor();
		this._probeStarted = this._probeFastestDomain();
	}

	async onLoad() {
		// Make sure we do not return from onLoad until the probe has settled,
		// so that dependents which await addon load get a fully-ready proxy.
		await this._probeStarted;
	}

	async _probeFastestDomain() {
		try {
			this._proxyBase = await this._findFastestDomain();
		} catch {
			this._proxyBase = null;
		}

		if (this._proxyBase)
			this.log?.info?.(`Using proxy domain: ${this._proxyBase}`);
		else
			this.log?.warn?.('All proxy domains unavailable, proxy disabled');

		this._readyResolve?.();
	}

	ready() {
		return this._ready;
	}

	onEnable() {
		this.settings.add(`${SETTING_PREFIX}.enabled`, {
			default: true,
			ui: {
				sort: 0,
				path: 'Add-Ons > ReYohoho Emotes Proxy',
				title: 'Enable Proxy',
				description: 'Proxy API and CDN requests through the fastest available RTE mirror. The endpoint is selected automatically on startup.',
				component: 'setting-check-box'
			}
		});

		this.settings.add(`${SETTING_PREFIX}.7tv-enabled`, {
			default: true,
			ui: {
				sort: 1,
				path: 'Add-Ons > ReYohoho Emotes Proxy >> Services',
				title: '7TV',
				description: 'Proxy 7TV API and CDN requests (7tv.io, 7tv.app, cdn.7tv.app)',
				component: 'setting-check-box'
			}
		});

		this.settings.add(`${SETTING_PREFIX}.bttv-enabled`, {
			default: true,
			ui: {
				sort: 2,
				path: 'Add-Ons > ReYohoho Emotes Proxy >> Services',
				title: 'BTTV',
				description: 'Proxy BetterTTV API and CDN requests (api.betterttv.net, cdn.betterttv.net)',
				component: 'setting-check-box'
			}
		});

		this.settings.add(`${SETTING_PREFIX}.ffz-enabled`, {
			default: true,
			ui: {
				sort: 3,
				path: 'Add-Ons > ReYohoho Emotes Proxy >> Services',
				title: 'FFZ',
				description: 'Proxy FrankerFaceZ API and CDN requests (cdn.frankerfacez.com, cdn2.frankerfacez.com, api.frankerfacez.com, api2.frankerfacez.com)',
				component: 'setting-check-box'
			}
		});

		this.settings.add(`${SETTING_PREFIX}.badges`, {
			default: true,
			ui: {
				sort: 10,
				path: 'Add-Ons > ReYohoho Emotes Proxy >> Badges',
				title: 'ReYohoho Badges',
				description: 'Show custom ReYohoho badges in chat.\n\n(Per-badge visibility can be set in [Chat >> Badges > Visibility > Add-Ons](~chat.badges.tabs.visibility))',
				component: 'setting-check-box'
			},
			changed: () => this._toggleBadges()
		});

		this.settings.add(`${SETTING_PREFIX}.lasqamons`, {
			default: true,
			ui: {
				sort: 11,
				path: 'Add-Ons > ReYohoho Emotes Proxy >> Badges',
				title: 'Lasqamon badges in Lasqa’s chat',
				component: 'setting-check-box'
			},
			changed: () => this._lasqamons.sync()
		});

		this.settings.add(`${SETTING_PREFIX}.paints`, {
			default: true,
			ui: {
				sort: 20,
				path: 'Add-Ons > ReYohoho Emotes Proxy >> Paints',
				title: 'RTE Nametag Paints',
				description: 'Show custom RTE username paints (gradients & images) in chat.',
				component: 'setting-check-box'
			},
			changed: () => this._togglePaints()
		});

		// Interceptor is installed eagerly in the constructor so it covers
		// requests made by addons that load in parallel. Keep this idempotent
		// call as a safety net in case the addon is re-enabled at runtime.
		this._installFetchInterceptor();

		this.chat.addTokenizer({
			type: 'reyohoho-paint',
			priority: 100,
			process: this._onPaintMessage.bind(this)
		});

		this.resolve('tooltips')?.define('reyohoho-paint', target => {
			const paintId = target?.dataset?.rtePaintId;
			const paint = this._paintDefs.get(paintId);
			if (!paint?.name) return FrankerFaceZ.utilities.tooltip.NoContent;
			const source = paint._source === '7tv' ? '7TV' : 'RTE';
			return FrankerFaceZ.utilities.dom.createElement('span', null, `${source} Paint: ${paint.name}`);
		});

		this._registerCurrentUser();
		this._stopWinter = winter.subscribe(() => {
			// Keep FFZ badge IDs and assignments stable. Only replace the image.
			this.emit(':winter-badge');
			if (!this._defaultBadgeUrls.size) return;
			for (const [id, {kind, url}] of this._defaultBadgeUrls)
				this._loadBadgeImage(id, kind, winter.getOption()?.url || url);
			this.badges.buildBadgeCSS();
			this.emit('chat:update-lines');
		});
		this._startBadgeRefresh();
		this._lasqamons.enable();
		this._preloadPaints();
	}

	onDisable() {
		this._stopWinter?.();
		this._removeFetchInterceptor();
		this.chat.removeTokenizer('reyohoho-paint');
		this._lasqamons.disable();
		this._stopBadgeRefresh();
		this._cleanupBadges();
		this._cleanupPaints();
	}

	// ================================================================
	//  Proxy
	// ================================================================

	isEnabled() {
		try {
			const v = this.settings?.get?.(`${SETTING_PREFIX}.enabled`);
			return v === undefined ? true : v;
		} catch {
			return true;
		}
	}

	isServiceEnabled(service) {
		try {
			const v = this.settings?.get?.(`${SETTING_PREFIX}.${service}-enabled`);
			return v === undefined ? true : v;
		} catch {
			return true;
		}
	}

	getProxyUrl() {
		if (!this.isEnabled() || !this._proxyBase) return null;
		return `${this._proxyBase}/`;
	}

	// Returns a `wss://` endpoint on the fastest RTE mirror for the given
	// service (currently only 7TV), or null when the proxy is disabled/not
	// ready or the service is not proxied over WebSocket.
	getWebSocketUrl(service) {
		if (!this.isEnabled() || !this._proxyBase) return null;
		if (!this.isServiceEnabled(service)) return null;

		const path = SERVICE_WS_PATHS[service];
		if (!path) return null;

		return this._proxyBase.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:') + path;
	}

	applyProxy(url, service) {
		if (!this._proxyBase || !this.isEnabled()) return url;

		if (!this._parseProxyTarget(url)) return url;
		service ||= this._detectService(url);
		if (!service || !this.isServiceEnabled(service)) return url;
		return `${this._proxyBase}/${url.startsWith('//') ? `https:${url}` : url}`;
	}

	_parseProxyTarget(url) {
		try {
			const parsed = new URL(url.startsWith('//') ? `https:${url}` : url);
			if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
			if (parsed.hostname === 'rte.net.ru' || parsed.hostname.endsWith('.rte.net.ru')) return null;
			return parsed;
		} catch { return null; }
	}

	_detectService(url) {
		const parsed = this._parseProxyTarget(url);
		if (!parsed) return null;
		for (const [service, hosts] of Object.entries(SERVICE_HOSTS)) {
			if (hosts.some(h => parsed.hostname === h || parsed.hostname.endsWith(`.${h}`)))
				return service;
		}
		return null;
	}

	_isApiHost(url) {
		return API_HOSTS.has(this._parseProxyTarget(url)?.hostname);
	}

	_installFetchInterceptor() {
		if (this._origFetch) return;

		this._origFetch = window.fetch;
		const self = this;

		const rewrite = (input, url) => {
			let proxied = url.startsWith('//')
				? `${self._proxyBase}/https:${url}`
				: `${self._proxyBase}/${url}`;

			if (Date.now() < self._bypassCacheUntil && self._isApiHost(url))
				proxied += (proxied.includes('?') ? '&' : '?') + '_t=' + Date.now();

			if (typeof input === 'string')
				return proxied;
			if (input instanceof Request)
				return new Request(proxied, input);
			return input;
		};

		window.fetch = function(input, init) {
			if (!self.isEnabled())
				return self._origFetch.call(window, input, init);

			const url = typeof input === 'string'
				? input
				: (input instanceof Request ? input.url : '');

			const service = self._detectService(url);
			if (!service || !self.isServiceEnabled(service))
				return self._origFetch.call(window, input, init);

			const proxiedFetch = () => {
				if (service !== '7tv' || !init?.rteChannelPack)
					return self._origFetch.call(window, rewrite(input, url), init);

				const headers = new Headers(init.headers);
				headers.set('Accept', 'application/json; rte-channel=1');
				return self._origFetch.call(window, rewrite(input, url), {...init, headers});
			};

			// Proxy base already selected: rewrite immediately.
			if (self._proxyBase)
				return proxiedFetch();

			// Probe still running: defer the request until we know whether a
			// proxy is available. Keeps early 7TV/BTTV/FFZ API calls from
			// leaking through unproxied while the fastest-domain race runs.
			return self._ready.then(() => {
				if (!self.isEnabled() || !self._proxyBase || !self.isServiceEnabled(service))
					return self._origFetch.call(window, input, init);
				return proxiedFetch();
			});
		};
	}

	enableCacheBypass(duration = 30000) {
		this._bypassCacheUntil = Math.max(this._bypassCacheUntil, Date.now() + duration);
		this.log?.info?.(`Cache bypass enabled for ${duration}ms`);
	}

	_removeFetchInterceptor() {
		if (!this._origFetch) return;
		window.fetch = this._origFetch;
		this._origFetch = null;
	}

	async _findFastestDomain() {
		const probes = STAREGE_DOMAINS.map(async domain => {
			const ctrl = new AbortController();
			const timer = setTimeout(() => ctrl.abort(), 3000);
			try {
				const resp = await fetch(`${domain}/https://google.com`, {
					method: 'HEAD',
					signal: ctrl.signal
				});
				clearTimeout(timer);
				if (!resp.ok) throw new Error('not ok');
				return domain;
			} catch (err) {
				clearTimeout(timer);
				throw err;
			}
		});

		return Promise.any(probes);
	}

	// ================================================================
	//  Badges
	// ================================================================

	getWinterBadges() {
		const selected = winter.getOption();
		return this.enabled && selected ? {id: selected.id, options: winter.options} : null;
	}

	chooseWinterBadge(id) {
		winter.choose(id);
	}

	_startBadgeRefresh() {
		this._stopBadgeRefresh();

		// Wait for the proxy probe to settle so the very first request goes
		// through the chosen RTE mirror. Subsequent refreshes run on a fixed
		// interval, regardless of the result of the initial fetch.
		this._ready.then(() => {
			this._refreshBadgeList();
		});

		this._badgeRefreshTimer = setInterval(() => {
			this._refreshBadgeList();
		}, BADGE_REFRESH_INTERVAL);
	}

	_stopBadgeRefresh() {
		if (this._badgeRefreshTimer) {
			clearInterval(this._badgeRefreshTimer);
			this._badgeRefreshTimer = null;
		}
	}

	async _refreshBadgeList() {
		if (!this._proxyBase) return;
		if (this._badgeRefreshInFlight) return this._badgeRefreshInFlight;

		const promise = (async () => {
			try {
				// Pull every badge kind in parallel so a slow staff endpoint
				// cannot delay the regular badge list (or vice versa).
				const results = await Promise.all(BADGE_KINDS.map(async kind => {
					try {
						const resp = await fetch(`${this._proxyBase}${kind.path}`);
						if (!resp.ok) {
							this.log.warn(`Badge list fetch failed for ${kind.key}: ${resp.status}`);
							return {kind, list: []};
						}

						const list = await resp.json();
						if (!Array.isArray(list)) {
							this.log.warn(`Badge list response for ${kind.key} is not an array`);
							return {kind, list: []};
						}

						return {kind, list};
					} catch (err) {
						this.log.warn(`Failed to fetch ${kind.key} badges:`, err);
						return {kind, list: []};
					}
				}));

				this._applyBadgeLists(results);
			} catch (err) {
				this.log.warn('Failed to refresh badge list:', err);
			} finally {
				this._badgeRefreshInFlight = null;
			}
		})();

		this._badgeRefreshInFlight = promise;
		return promise;
	}

	_applyBadgeLists(results) {
		// Always wipe previous state first so changing badge URLs (the `?v=`
		// cache buster updates on every refresh) cannot stack duplicates.
		this._clearAllBadges();

		const enabled = this.settings.get(`${SETTING_PREFIX}.badges`);

		for (const {kind, list} of results) {
			for (const entry of list) {
				const userId = entry?.userId;
				const badgeUrl = entry?.badgeUrl;
				if (!userId || !badgeUrl) continue;

				const badgeId = this._ensureBadgeDef(kind, badgeUrl);
				const userKey = String(userId);

				let bag = this._userBadgeIds.get(userKey);
				if (!bag) {
					bag = new Set();
					this._userBadgeIds.set(userKey, bag);
				}
				bag.add(badgeId);

				if (enabled)
					this.chat.getUser(userKey).addBadge(BADGE_PROVIDER, badgeId);
			}
		}

		this.badges.buildBadgeCSS();
		this.emit('chat:update-lines');
	}

	_clearAllBadges() {
		// Drop our badge from every known user. Iterating all users covers any
		// cached User instances that may not be in `_userBadgeIds` anymore.
		for (const user of this.chat.iterateUsers())
			user.removeAllBadges(BADGE_PROVIDER);

		// Drop FFZ-side badge definitions as well so changing image URLs do
		// not leave orphaned entries lying around between refreshes.
		for (const badgeId of this._badgeUrlToId.values())
			this.badges.removeBadge(badgeId, false);

		this._badgeUrlToId.clear();
		this._defaultBadgeUrls.clear();
		this._userBadgeIds.clear();
	}

	_ensureBadgeDef(kind, url) {
		const cacheKey = `${kind.key}:${url}`;
		const existing = this._badgeUrlToId.get(cacheKey);
		if (existing)
			return existing;

		const id = `addon.reyohoho-emotes-proxy.badge-${++this._badgeIdCounter}`;
		this._badgeUrlToId.set(cacheKey, id);

		if (kind.key === 'main' && winter.isDefaultBadge(url)) {
			this._defaultBadgeUrls.set(id, {kind, url});
			url = winter.getOption()?.url || url;
		}
		this._loadBadgeImage(id, kind, url);
		return id;
	}

	_loadBadgeImage(id, {title, slot}, url) {
		this.badges.loadBadgeData(id, {
			id,
			title,
			slot,
			image: url,
			urls: {1: url, 2: url, 4: url},
			click_url: 'https://t.me/ReYohoho',
			no_invert: true
		}, false);
	}

	_toggleBadges() {
		this._lasqamons.sync();
		const enabled = this.settings.get(`${SETTING_PREFIX}.badges`);
		if (!enabled) {
			for (const user of this.chat.iterateUsers())
				user.removeAllBadges(BADGE_PROVIDER);
		} else {
			for (const [userId, badgeIds] of this._userBadgeIds) {
				const user = this.chat.getUser(userId);
				for (const badgeId of badgeIds)
					user.addBadge(BADGE_PROVIDER, badgeId);
			}
		}
		this.emit('chat:update-lines');
	}

	_cleanupBadges() {
		this._clearAllBadges();
		this.badges.buildBadgeCSS();
		this.emit('chat:update-lines');
	}

	async _registerCurrentUser() {
		if (!this._proxyBase) return;
		try {
			const site = this.resolve('site');
			const user = site?.getUser?.();
			if (!user?.id) return;

			await fetch(`${this._proxyBase}/api/badge-users`, {
				method: 'POST',
				headers: {'Content-Type': 'application/json'},
				body: JSON.stringify({userId: user.id})
			});
		} catch (err) {
			this.log.warn('Failed to register current user for badges:', err);
		}
	}

	// ================================================================
	//  Paints
	// ================================================================

	_onPaintMessage(tokens, msg) {
		const user = msg?.user;
		const userId = user?.userID || user?.id;
		if (!userId || !this._proxyBase)
			return tokens;
		if (!this.settings.get(`${SETTING_PREFIX}.paints`))
			return tokens;
		if (msg.ffz_user_props?.['data-seventv-paint-id'])
			return tokens;

		const cached = this._userPaintCache.get(userId);
		if (cached && Date.now() - cached.ts < PAINT_CACHE_TTL) {
			if (cached.paintId)
				this._applyPaintToMsg(msg, cached.paintId);
			return tokens;
		}

		if (!this._paintPending.has(userId))
			this._fetchUserPaint(userId);

		return tokens;
	}

	getUserPaintByLogin(login) {
		if (!login) return null;

		const userId = this.chat?.user_id_cache?.get?.(login);
		if (!userId) return null;

		const cached = this._userPaintCache.get(userId);
		if (cached && Date.now() - cached.ts < PAINT_CACHE_TTL)
			return cached.paintId || null;

		if (!this._paintPending.has(userId))
			this._fetchUserPaint(userId);

		return null;
	}

	_applyPaintToMsg(msg, paintId) {
		msg.ffz_user_class = msg.ffz_user_class || new Set();
		msg.ffz_user_class.add('rte-paint');
		msg.ffz_user_class.add('rte-painted-content');
		msg.ffz_user_class.add('ffz-tooltip');
		msg.ffz_user_class.add('ffz-tooltip--no-mouse');

		msg.ffz_user_props = {
			...msg.ffz_user_props,
			'data-rte-paint-id': paintId,
			'data-rte-painted-text': 'true',
			'data-tooltip-type': 'reyohoho-paint'
		};
	}

	async _preloadPaints() {
		if (!this._proxyBase) return;
		try {
			const resp = await fetch(`${this._proxyBase}/api/paints`);
			if (!resp.ok) return;
			const json = await resp.json();
			for (const p of json.paints || []) {
				if (p?.id) {
					this._paintDefs.set(p.id, p);
					this._ensurePaintCSS(p);
				}
			}
		} catch (err) {
			this.log.warn('Failed to preload paints:', err);
		}
	}

	async _fetchUserPaint(userId) {
		if (this._paintPending.has(userId)) return;
		this._paintPending.add(userId);

		try {
			const resp = await fetch(`${this._proxyBase}/api/paint/${userId}`);
			if (!resp.ok) {
				this._userPaintCache.set(userId, {paintId: null, ts: Date.now()});
				return;
			}

			const data = await resp.json();
			if (!data?.has_paint || !data?.paint_id) {
				this._userPaintCache.set(userId, {paintId: null, ts: Date.now()});
				return;
			}

			const paintId = data.paint_id;
			this._userPaintCache.set(userId, {paintId, ts: Date.now()});

			if (!this._paintDefs.has(paintId))
				await this._fetchPaintDef(paintId);

			if (!this.settings.get(`${SETTING_PREFIX}.paints`))
				return;

			this._updatePaintLines(userId);
		} catch (err) {
			this.log.warn(`Paint fetch failed for ${userId}:`, err);
			this._userPaintCache.set(userId, {paintId: null, ts: Date.now()});
		} finally {
			this._paintPending.delete(userId);
		}
	}

	async _fetchPaintDef(paintId) {
		if (this._paintDefs.has(paintId)) return;
		try {
			const resp = await fetch(`${this._proxyBase}/api/paints/${paintId}`);
			if (!resp.ok) return;
			const paint = await resp.json();
			if (paint?.id) {
				this._paintDefs.set(paint.id, paint);
				this._ensurePaintCSS(paint);
			}
		} catch (err) {
			this.log.warn(`Paint def fetch failed for ${paintId}:`, err);
		}
	}

	// ---- Paint CSS ----

	_getPaintSheet() {
		if (this._paintSheet) return this._paintSheet;

		const s = document.createElement('style');
		s.id = 'rte-paint-styles';
		document.head.appendChild(s);

		s.sheet.insertRule('.rte-painted-content { background-color: currentcolor; }');
		s.sheet.insertRule('.rte-painted-content > .chat-author__intl-login { opacity: 1; }');
		s.sheet.insertRule(`[data-rte-painted-text="true"] {
			-webkit-text-fill-color: transparent;
			background-clip: text !important;
			-webkit-background-clip: text !important;
			font-weight: 700;
		}`);

		this._paintSheet = s.sheet;
		return this._paintSheet;
	}

	_ensurePaintCSS(paint) {
		if (!paint?.id) return;

		if (!paint.gradients?.length && paint.function) {
			paint.gradients = [{
				function: paint.function,
				canvas_repeat: '',
				size: [1, 1],
				shape: paint.shape,
				image_url: paint.image_url,
				stops: paint.stops ?? [],
				repeat: paint.repeat ?? false,
				angle: paint.angle,
			}];
		}

		if (!paint.gradients?.length) return;

		const gradients = paint.gradients.map(g => this._createGradient(g));
		const filter = paint.shadows
			? paint.shadows.map(s => this._createDropShadow(s)).join(' ')
			: '';

		const selector = `.rte-paint[data-rte-paint-id="${paint.id}"]`;
		const rule = `${selector} {
			color: ${paint.color ? this._intToRgba(paint.color) : 'inherit'};
			background-image: ${gradients.map(g => g[0]).join(', ')};
			background-position: ${gradients.map(g => g[1]).join(', ')};
			background-size: ${gradients.map(g => g[2]).join(', ')};
			background-repeat: ${gradients.map(g => g[3]).join(', ')};
			filter: ${filter || 'inherit'};
			${paint.text ? `
				font-weight: ${paint.text.weight ? paint.text.weight * 100 : 'inherit'};
				-webkit-text-stroke-width: ${paint.text.stroke ? `${paint.text.stroke.width}px` : 'inherit'};
				-webkit-text-stroke-color: ${paint.text.stroke ? this._intToRgba(paint.text.stroke.color) : 'inherit'};
				text-shadow: ${paint.text.shadows?.map(s =>
					`${s.x_offset}px ${s.y_offset}px ${s.radius}px ${this._intToRgba(s.color)}`
				).join(', ') ?? 'unset'};
				text-transform: ${paint.text.transform ?? 'unset'};
			` : ''}
		}`;

		const sheet = this._getPaintSheet();
		if (!sheet) return;

		for (let i = 0; i < sheet.cssRules.length; i++) {
			if (sheet.cssRules[i] instanceof CSSStyleRule && sheet.cssRules[i].selectorText === selector) {
				sheet.deleteRule(i);
				sheet.insertRule(rule, i);
				return;
			}
		}

		sheet.insertRule(rule, sheet.cssRules.length);
	}

	_createGradient(gradient) {
		const result = ['', '', '', ''];
		const args = [];

		switch (gradient.function) {
			case 'LINEAR_GRADIENT':
				args.push(`${gradient.angle ?? 0}deg`);
				break;
			case 'RADIAL_GRADIENT':
				args.push(gradient.shape ?? 'circle');
				break;
			case 'URL': {
				let imgUrl = gradient.image_url ?? '';
				if (imgUrl && this._proxyBase) {
					if (imgUrl.startsWith('http'))
						imgUrl = `${this._proxyBase}/${imgUrl}`;
					else
						imgUrl = `${this._proxyBase}/${imgUrl.replace(/^\/+/, '')}`;
				}
				args.push(imgUrl);
				break;
			}
		}

		let funcPrefix = '';
		if (gradient.function !== 'URL') {
			funcPrefix = gradient.repeat ? 'repeating-' : '';
			for (const stop of gradient.stops || [])
				args.push(`${this._intToRgba(stop.color)} ${stop.at * 100}%`);
		}

		result[0] = `${funcPrefix}${gradient.function.toLowerCase().replace('_', '-')}(${args.join(', ')})`;
		result[1] = gradient.at?.length === 2 ? `${gradient.at[0] * 100}% ${gradient.at[1] * 100}%` : '';
		result[2] = gradient.size?.length === 2 ? `${gradient.size[0] * 100}% ${gradient.size[1] * 100}%` : '';
		result[3] = gradient.canvas_repeat ?? 'unset';

		return result;
	}

	_createDropShadow(shadow) {
		return `drop-shadow(${shadow.x_offset}px ${shadow.y_offset}px ${shadow.radius}px ${this._intToRgba(shadow.color)})`;
	}

	_intToRgba(num) {
		if (num == null) return 'transparent';
		const n = typeof num === 'number' ? num : parseInt(num, 10);
		return `rgba(${(n >>> 24) & 0xff},${(n >>> 16) & 0xff},${(n >>> 8) & 0xff},${((n & 0xff) / 255).toFixed(3)})`;
	}

	// ---- Paint lifecycle ----

	_updatePaintLines(userId) {
		const cached = this._userPaintCache.get(userId);
		const paintId = cached?.paintId;

		for (const {message, update} of this.chat.iterateMessages()) {
			const uid = message.user?.userID || message.user?.id;
			if (uid !== userId) continue;
			if (message.ffz_user_props?.['data-seventv-paint-id']) continue;

			if (paintId) {
				this._applyPaintToMsg(message, paintId);
			} else {
				this._removePaintFromMsg(message);
			}
			update();
		}
	}

	_removePaintFromMsg(msg) {
		if (msg.ffz_user_class) {
			msg.ffz_user_class.delete('rte-paint');
			msg.ffz_user_class.delete('rte-painted-content');
			msg.ffz_user_class.delete('ffz-tooltip');
			msg.ffz_user_class.delete('ffz-tooltip--no-mouse');
		}
		if (msg.ffz_user_props?.['data-rte-paint-id']) {
			delete msg.ffz_user_props['data-rte-paint-id'];
			delete msg.ffz_user_props['data-rte-painted-text'];
			delete msg.ffz_user_props['data-tooltip-type'];
		}
	}

	_togglePaints() {
		const enabled = this.settings.get(`${SETTING_PREFIX}.paints`);
		for (const {message, update} of this.chat.iterateMessages()) {
			if (message.ffz_user_props?.['data-seventv-paint-id']) continue;

			const uid = message.user?.userID || message.user?.id;
			const paintId = enabled && uid ? this._userPaintCache.get(uid)?.paintId : null;

			if (paintId)
				this._applyPaintToMsg(message, paintId);
			else
				this._removePaintFromMsg(message);

			update();
		}
	}

	_cleanupPaints() {
		const sheet = document.getElementById('rte-paint-styles');
		if (sheet) sheet.remove();
		this._paintSheet = null;

		for (const {message, update} of this.chat.iterateMessages()) {
			this._removePaintFromMsg(message);
			update();
		}

		this._paintDefs.clear();
		this._userPaintCache.clear();
	}
}

EmotesProxy.register();
