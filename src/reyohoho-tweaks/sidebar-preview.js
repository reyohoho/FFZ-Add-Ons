// Twitch uses the same Guest Star tooltip for the broadcaster's Knock button and live guest lists.
const GUEST_TOOLTIP = '.side-nav-guest-star-tooltip__body';
const TOOLTIP_SELECTOR = `.online-side-nav-channel-tooltip__body:not([data-rte-login]), ${GUEST_TOOLTIP}`;
// Collapsed sidebar: the card itself is the link; expanded: the link sits inside div.side-nav-card
const SIDEBAR_CARD_SELECTOR = 'a.side-nav-card, a.side-nav-card__link';
const OWN_CARD_SELECTOR = 'a[data-rte-stream-title], .rte-friends-sidebar-card a[href^="/"]';
const PREVIEW_CLASS = 'rte-sidebar-preview';
// Twitch refreshes live thumbnails every few minutes; bucket the cache-buster so hovering does not refetch every time
const THUMBNAIL_BUCKET_MS = 60 * 1000;
const VIDEO_CLASS = 'rte-sidebar-preview-video';
const VIDEO_HOVER_DELAY_MS = 200;
const VIDEO_MIN_HEIGHT = 360;
const PLAY_FALLBACK_MS = 1500;
const PLAYER_ORIGIN = 'https://player.twitch.tv';
// Embed player protocol, see player.twitch.tv/js/embed/v1.js
const EMBED_NAMESPACE = 'twitch-embed-player-proxy';
const PlayerCommands = {PAUSE: 2, PLAY: 3, SET_CHANNEL: 5, SET_QUALITY: 8};

function getLoginFromCard(card) {
	const login = card.getAttribute('href')?.split('/')[1];
	return /^[a-z0-9_]+$/i.test(login ?? '') ? login.toLowerCase() : null;
}

function guestPreviewSide({top, bottom}, height, viewportHeight) {
	// Leave room for the gap and the frame without changing Twitch's Popper measurements.
	const space = height + 18;
	if (top >= space) return 'above';
	if (viewportHeight - bottom >= space) return 'below';
	return 'none';
}

export default class SidebarPreview {
	constructor(addon) {
		this.addon = addon;
		this.enabled = false;
		this.video = false;
		this.observer = new MutationObserver(this.checkTooltips);
	}

	update() {
		const enabled = this.addon.isOn('sidebar.preview');
		const video = enabled && this.addon.isOn('sidebar.preview-video');
		if (this.enabled === enabled && this.video === video) return;
		this.video = video;
		clearTimeout(this.videoTimer);
		this.hideVideo();
		this.videoLayer?.remove();
		this.videoLayer = null;
		this.switchingChannel = false;
		const listenVideo = video ? 'addEventListener' : 'removeEventListener';
		window[listenVideo]('message', this.handlePlayerMessage);
		document[listenVideo]('visibilitychange', this.handleVisibility);
		if (enabled === this.enabled) {
			const image = document.querySelector(`img.${PREVIEW_CLASS}`);
			if (video && image) this.scheduleVideo(image);
			return;
		}
		this.enabled = enabled;
		for (const link of document.querySelectorAll('a[data-rte-stream-title]')) {
			if (enabled) link.removeAttribute('title');
			else link.title = link.dataset.rteStreamTitle;
		}
		this.observer.disconnect();
		clearTimeout(this.observerTimer);
		this.observerTimer = null;
		this.hoveredLogin = null;
		this.hideTooltip();
		this.removeGuestPreview?.();
		document.querySelectorAll(`img.${PREVIEW_CLASS}`).forEach(image => image.remove());
		const listen = enabled ? 'addEventListener' : 'removeEventListener';
		for (const type of ['mouseover', 'focusin', 'keydown'])
			document[listen](type, this.trackCard, true);
		for (const type of ['mouseout', 'focusout'])
			document[listen](type, this.leaveCard, true);
	}

	// Our cards carry an explicit login. Never put their thumbnail into a fading native dialog.
	showTooltip(anchor, login) {
		if (this.anchor === anchor) return;
		this.hideTooltip();
		const tooltip = document.createElement('div');
		tooltip.className = 'rte-sidebar-tooltip';
		const body = document.createElement('div');
		body.className = 'online-side-nav-channel-tooltip__body';
		body.dataset.rteLogin = login;
		const text = document.createElement('p');
		text.textContent = anchor.dataset.rteStreamTitle || anchor.textContent;
		body.append(text);
		tooltip.append(body);
		document.body.append(tooltip);
		this.anchor = anchor;
		this.tooltip = tooltip;
		// Favorites and Friends can replace a hovered link without firing mouseout.
		this.observer.observe(document.body, {subtree: true, childList: true});
		this.addPreview(body);
		const rect = anchor.getBoundingClientRect();
		tooltip.style.left = `${rect.right + 12}px`;
		tooltip.style.top = `${Math.max(4, Math.min(rect.top, window.innerHeight - tooltip.offsetHeight - 4))}px`;
	}

	hideTooltip() {
		this.tooltip?.remove();
		this.tooltip = this.anchor = null;
		if (!this.observerTimer && !this.guestImage) this.observer.disconnect();
	}

	leaveCard = event => {
		if (this.anchor && this.anchor.contains(event.target) &&
			(!(event.relatedTarget instanceof Node) || !this.anchor.contains(event.relatedTarget)))
			this.hideTooltip();
	};

	// Twitch moves focus into a separate dialog. Remember the opener first, including keyboard navigation.
	trackCard = event => {
		if (event.type === 'keydown' && event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
		const own = event.target.closest?.(OWN_CARD_SELECTOR);
		if (own) {
			const login = getLoginFromCard(own);
			if (login) this.showTooltip(own, login);
			return;
		}
		if (this.anchor) this.hideTooltip();
		const card = event.target.closest?.(SIDEBAR_CARD_SELECTOR);
		if (!card) return;
		// Avoid two competing previews if the user explicitly enabled the optional third-party one.
		if (this.addon.resolve('addon.trubbel')?.enabled && this.addon.settings.get('addon.trubbel.twilight.sidebar.preview')) return;
		const login = getLoginFromCard(card);
		if (!login) return;
		this.hoveredLogin = login;

		// Twitch may reuse the same tooltip node or mount a new one in a portal after a short delay.
		// Elemental normally stops looking five seconds after navigation. Watch only while opening a tooltip.
		this.observer.observe(document.body, {subtree: true, childList: true});
		clearTimeout(this.observerTimer);
		this.observerTimer = setTimeout(() => {
			if (!this.guestImage && !this.anchor) this.observer.disconnect();
			this.observerTimer = null;
		}, 2000);
		const current = document.querySelector(TOOLTIP_SELECTOR);
		if (current) this.addPreview(current);
	};

	checkTooltips = mutations => {
		if (this.anchor && !this.anchor.isConnected) this.hideTooltip();
		if (this.guestImage && !this.guestImage.isConnected) this.removeGuestPreview?.();
		if (!this.observerTimer) {
			if (!this.guestImage && !this.anchor) this.observer.disconnect();
			return;
		}
		for (const mutation of mutations) {
			for (const node of mutation.addedNodes) {
				if (node.nodeType !== Node.ELEMENT_NODE || !node.isConnected) continue;
				const tooltip = node.matches(TOOLTIP_SELECTOR) ? node : node.querySelector(TOOLTIP_SELECTOR);
				if (tooltip) this.addPreview(tooltip);
			}
		}
	};

	addPreview(tooltip) {
		// Our own sidebar tooltips (favorites, friends) carry their channel
		const login = tooltip.dataset.rteLogin ?? this.hoveredLogin;
		if (login == null) return;

		let image = tooltip.querySelector(`.${PREVIEW_CLASS}`);
		if (image?.dataset.login === login) return;
		if (image == null) {
			image = document.createElement('img');
			image.className = PREVIEW_CLASS;
			image.alt = '';
			image.addEventListener('error', () => {
				if (tooltip.querySelector(`.${PREVIEW_CLASS}`) !== image) return;
				this.removeGuestPreview?.(tooltip);
				image.remove();
			});
			tooltip.prepend(image);
			if (tooltip.matches(GUEST_TOOLTIP)) this.watchGuestPreview(tooltip, image);
		}
		image.dataset.login = login;
		image.src = `https://static-cdn.jtvnw.net/previews-ttv/live_user_${login}-640x360.jpg?t=${Math.floor(
			Date.now() / THUMBNAIL_BUCKET_MS
		)}`;

		this.scheduleVideo(image);
	}

	// Keep the native button and participants in place, even if Twitch repositions the popup.
	watchGuestPreview(tooltip, image) {
		this.removeGuestPreview?.();
		this.guestImage = image;
		tooltip.classList.add('rte-sidebar-preview-anchor');
		const position = () => {
			if (!image.isConnected) return;
			const side = guestPreviewSide(tooltip.getBoundingClientRect(), image.offsetHeight, window.innerHeight);
			const previous = image.dataset.side;
			if (side === previous) return;
			image.dataset.side = side;
			if (side === 'none' && this.videoImage === image) this.hideVideo();
			if (previous === 'none' && side !== 'none') this.scheduleVideo(image);
		};
		const resize = new ResizeObserver(position);
		resize.observe(tooltip);
		resize.observe(document.documentElement);
		const move = new MutationObserver(position);
		const popper = tooltip.closest('[data-popper-placement]');
		const popup = popper || tooltip.closest('.tw-dialog-layer');
		if (popup) move.observe(popup, {attributes: true, attributeFilter: ['style'], subtree: !popper});
		this.removeGuestPreview = (node = tooltip) => {
			if (node !== tooltip) return;
			resize.disconnect();
			move.disconnect();
			if (this.videoImage === image) this.hideVideo();
			tooltip.classList.remove('rte-sidebar-preview-anchor');
			image.remove();
			this.guestImage = null;
			this.removeGuestPreview = null;
		};
	}

	handleVisibility = () => {
		if (document.hidden) {
			clearTimeout(this.videoTimer);
			this.hideVideo();
		} else {
			const image = document.querySelector(`img.${PREVIEW_CLASS}`);
			if (image) this.scheduleVideo(image);
		}
	};

	scheduleVideo(image) {
		clearTimeout(this.videoTimer);
		if (!this.video) return;
		if (this.videoImage) this.hideVideo();
		const {login} = image.dataset;
		this.videoTimer = setTimeout(() => this.showVideo(login, image), VIDEO_HOVER_DELAY_MS);
	}

	sendPlayerCommand(eventName, params = null) {
		this.videoLayer?.firstChild.contentWindow?.postMessage(
			{eventName, params, namespace: EMBED_NAMESPACE},
			PLAYER_ORIGIN
		);
	}

	// Twitch recreates the tooltip on every hover, so one player lives in our own fixed layer laid over the thumbnail
	showVideo(login, image) {
		if (document.hidden || !image.isConnected || image.dataset.side === 'none' || image.dataset.login !== login) return;

		if (this.videoLayer == null) {
			this.playerReady = false;
			const iframe = document.createElement('iframe');
			// No allow="autoplay": the player can only start muted
			iframe.src = `${PLAYER_ORIGIN}/?channel=${login}&parent=${window.location.hostname}&muted=true&controls=false&autoplay=true`;
			this.videoLayer = document.createElement('div');
			this.videoLayer.className = VIDEO_CLASS;
			this.videoLayer.append(iframe);
			document.body.append(this.videoLayer);
		} else if (this.videoLogin !== login) {
			this.videoLayer.classList.remove('playing');
			this.switchingChannel = true;
			this.sendPlayerCommand(PlayerCommands.SET_CHANNEL, login);
			// Usually PLAY on Ready (handlePlayerMessage); this covers a missed Ready
			clearTimeout(this.playFallbackTimer);
			this.playFallbackTimer = setTimeout(() => {
				if (!this.videoLayer.hidden && !this.videoLayer.classList.contains('playing')) {
					this.sendPlayerCommand(PlayerCommands.PLAY);
				}
			}, PLAY_FALLBACK_MS);
		} else {
			this.sendPlayerCommand(PlayerCommands.PLAY);
		}

		this.videoLogin = login;
		this.qualityLogin = null;
		this.videoImage = image;
		this.videoLayer.hidden = false;
		this.followImage();
	}

	followImage = () => {
		if (!this.videoImage?.isConnected) {
			this.hideVideo();
			return;
		}
		const {top, left, width, height} = this.videoImage.getBoundingClientRect();
		Object.assign(this.videoLayer.style, {
			top: `${top}px`,
			left: `${left}px`,
			width: `${width}px`,
			height: `${height}px`,
		});
		this.videoFrame = requestAnimationFrame(this.followImage);
	};

	// Keeps a pending videoTimer: when Twitch replaces the tooltip on moving to the next card, the old image
	// disappears right after the new one has scheduled its video
	hideVideo() {
		cancelAnimationFrame(this.videoFrame);
		clearTimeout(this.playFallbackTimer);
		this.videoImage = null;
		if (this.videoLayer == null || this.videoLayer.hidden) return;
		// An iframe still loading the embed cannot receive Pause or SetChannel.
		// Discard only that frame and keep reusing an initialized player.
		if (!this.playerReady) {
			this.videoLayer.remove();
			this.videoLayer = null;
			return;
		}
		this.videoLayer.hidden = true;
		this.videoLayer.classList.remove('playing');
		this.sendPlayerCommand(PlayerCommands.PAUSE);
	}

	handlePlayerMessage = ({source, origin, data}) => {
		if (origin !== PLAYER_ORIGIN || this.videoLayer == null || source !== this.videoLayer.firstChild.contentWindow) return;
		if (data?.namespace !== EMBED_NAMESPACE || data.eventName !== 'UPDATE_STATE') return;
		const {playback, channelName, qualitiesAvailable} = data.params || {};
		if (!playback) return;
		this.playerReady = true;
		if (this.videoLayer.hidden) {
			if (playback === 'Playing') this.sendPlayerCommand(PlayerCommands.PAUSE);
			return;
		}
		// After SetChannel the player often stops at Ready instead of autoplaying the new channel
		if (playback === 'Ready' && channelName === this.videoLogin) {
			this.sendPlayerCommand(PlayerCommands.PLAY);
		}
		// Ads report Buffering, so the thumbnail stays until real video plays; later rebuffering keeps the video shown
		const shown = this.videoLayer.classList.contains('playing');
		// Right after SetChannel the player still reports "Playing" (with the new name) while showing the old stream,
		// so trust "Playing" only after the new channel went through Idle/Ready/Buffering
		if (channelName === this.videoLogin && playback !== 'Playing') this.switchingChannel = false;
		const playing = !this.switchingChannel && playback === 'Playing' && channelName === this.videoLogin;
		this.videoLayer.classList.toggle('playing', playing || (shown && playback === 'Buffering'));

		// The player resets quality on every channel switch and resume; resending it while playing makes the player restart
		if (!playing || this.qualityLogin === channelName || !Array.isArray(qualitiesAvailable)) return;
		const qualities = qualitiesAvailable.filter(({height}) => height > 0).sort((a, b) => a.height - b.height);
		const quality = qualities.find(({height}) => height >= VIDEO_MIN_HEIGHT) ?? qualities.at(-1);
		if (quality == null) return;
		this.qualityLogin = channelName;
		this.sendPlayerCommand(PlayerCommands.SET_QUALITY, quality.group);
	};
}
