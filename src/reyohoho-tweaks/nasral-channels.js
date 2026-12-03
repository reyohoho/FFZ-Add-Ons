import gql from 'graphql-tag';
import {isNasralActive, NASRAL_ENDS_AT, parseParticipants, sortParticipants} from './nasral-data.js';

const API_URL = 'https://api.eventlab.dev/api/nassal/streams';
const SETTING = 'sidebar.nasral-2026';
const QUERY = gql`
	query RTENasralChannels($logins: [String!]) {
		users(logins: $logins) {
			login displayName profileImageURL(width: 70)
			stream { title viewersCount game { displayName } }
		}
	}
`;

export default class NasralChannels {
	constructor(addon) {
		this.addon = addon;
		this.section = null;
		this.channelStatuses = new Map();
		this.timer = null;
		this.expiryTimer = null;
		this.request = null;
		this.expanded = false;
		this.placeSection = this.placeSection.bind(this);
		this.observer = new MutationObserver(this.placeSection);
		this.Sidebar = addon.elemental.define('rte-nasral-sidebar', '#side-nav', null, null, 0);
		// Retire the setting at the deadline even when the sidebar or add-on is disabled.
		this.scheduleExpiry();
	}

	isEnabled() {
		return isNasralActive() && this.addon.isOn(SETTING);
	}

	scheduleExpiry() {
		this.expiryTimer = null;
		if (!isNasralActive()) {
			this.update();
			return;
		}
		this.expiryTimer = setTimeout(() => this.scheduleExpiry(), Math.min(NASRAL_ENDS_AT - Date.now(), 2 ** 31 - 1));
	}

	update() {
		if (!isNasralActive()) this.addon.settings.remove(`addon.reyohoho-tweaks.${SETTING}`);
		if (!this.isEnabled()) {
			clearInterval(this.timer);
			this.timer = null;
			this.request?.abort();
			this.request = null;
			this.Sidebar.off('mount', this.observeSidebar, this);
			this.observer.disconnect();
			this.section?.remove();
			this.section = null;
			return;
		}
		if (this.timer != null) return;
		this.renderParticipants([]);
		this.Sidebar.on('mount', this.observeSidebar, this);
		this.Sidebar.each(sidebar => this.observeSidebar(sidebar));
		this.timer = setInterval(() => this.refresh(), 60000);
		this.refresh();
	}

	observeSidebar(sidebar) {
		this.observer.disconnect();
		if (!this.isEnabled()) return;
		this.observer.observe(sidebar, {childList: true, subtree: true});
		this.placeSection();
	}

	placeSection() {
		if (!this.section || !this.isEnabled()) return;
		const sideNav = document.getElementById('side-nav');
		const anchor = sideNav?.querySelector('.followed-side-nav-header')?.closest('.side-nav-section') ||
			sideNav?.querySelector('.side-nav-section');
		if (anchor?.parentElement && (this.section.parentElement !== anchor.parentElement || this.section.nextElementSibling !== anchor))
			anchor.parentElement.insertBefore(this.section, anchor);
	}

	createSection() {
		const section = document.createElement('section');
		section.id = 'rte-nasral-channels-sidebar';
		section.setAttribute('aria-label', 'NASRAL 2026');
		const header = document.createElement('div');
		header.className = 'rte-nasral-header';
		const title = document.createElement('a');
		title.textContent = 'NASRAL 2026';
		title.href = 'https://nasral.pro/';
		title.target = '_blank';
		title.rel = 'noopener noreferrer';
		const hide = document.createElement('button');
		hide.type = 'button';
		hide.textContent = this.addon.t('nasral.hide', 'Hide');
		hide.title = this.addon.t('nasral.hide-tooltip', 'Restore the list in Settings → Add-Ons → ReYohoho Tweaks → Sidebar.');
		hide.addEventListener('click', () => this.addon.setValue(`addon.reyohoho-tweaks.${SETTING}`, false));
		header.append(title, hide);
		const multistream = document.createElement('a');
		multistream.className = 'rte-nasral-multistream';
		multistream.href = 'https://eventlab.dev/nasral';
		multistream.target = '_blank';
		multistream.rel = 'noopener noreferrer';
		multistream.textContent = this.addon.t('nasral.multistream', 'Multistream');
		multistream.title = multistream.textContent;
		const list = document.createElement('div');
		list.className = 'rte-nasral-list';
		const more = document.createElement('button');
		more.type = 'button';
		more.className = 'rte-nasral-more';
		more.addEventListener('click', () => {
			this.expanded = !this.expanded;
			this.applyExpanded();
		});
		section.append(header, multistream, list, more);
		return section;
	}

	applyExpanded() {
		const cards = this.section.querySelectorAll('.rte-nasral-card');
		cards.forEach((card, index) => { card.hidden = !this.expanded && index >= 5; });
		const more = this.section.lastElementChild;
		more.hidden = cards.length <= 5;
		more.setAttribute('aria-expanded', String(this.expanded));
		more.textContent = this.expanded ? this.addon.t('nasral.less', 'Show less') : this.addon.t('nasral.more', 'Show more');
	}

	createCard(participant, status) {
		const stream = status.stream;
		const link = document.createElement('a');
		link.className = 'rte-nasral-card side-nav-card';
		link.href = participant.url || `/${participant.login}`;
		const name = status.displayName || participant.displayName;
		link.title = [name, participant.platform, stream?.title].filter(Boolean).join(' · ');
		if (participant.url) {
			link.target = '_blank';
			link.rel = 'noopener noreferrer';
		} else {
			link.addEventListener('click', event => {
				if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
				try {
					this.addon.router.push(`/${participant.login}`);
					event.preventDefault();
				} catch (_) {
					// Keep normal link navigation if Twitch's router is not mounted yet.
				}
			});
		}
		const avatar = document.createElement('span');
		avatar.className = 'rte-nasral-avatar';
		avatar.textContent = name.slice(0, 1).toUpperCase();
		if (status.profileImageURL) {
			const img = document.createElement('img');
			img.src = status.profileImageURL;
			img.alt = '';
			img.onerror = () => avatar.replaceChildren(name.slice(0, 1).toUpperCase());
			avatar.replaceChildren(img);
		}
		avatar.classList.toggle('rte-nasral-offline', !stream);
		const info = document.createElement('span');
		info.className = 'rte-nasral-info';
		const label = document.createElement('strong');
		label.textContent = name;
		const subtitle = document.createElement('span');
		subtitle.textContent = stream ? stream.game?.displayName || participant.platform : this.addon.t('nasral.offline', 'Offline');
		info.append(label, subtitle);
		link.append(avatar, info);
		if (stream) {
			const viewers = document.createElement('span');
			viewers.className = 'rte-nasral-viewers';
			viewers.textContent = stream.viewersCount == null ? '—' : new Intl.NumberFormat(this.addon.i18n.locale || undefined, {notation: 'compact', maximumFractionDigits: 1}).format(stream.viewersCount);
			link.append(viewers);
		}
		return link;
	}

	renderParticipants(participants, statuses = {}) {
		this.section ??= this.createSection();
		const rows = sortParticipants(participants.map(participant => {
			const key = `${participant.platform}:${participant.login}`;
			const previous = this.channelStatuses.get(key);
			const fresh = participant.url
				? {stream: participant.stream, ...(participant.avatar && {profileImageURL: participant.avatar})}
				: statuses[participant.login];
			const status = fresh ? {...previous, ...fresh} : previous;
			if (fresh) this.channelStatuses.set(key, status);
			return {
				participant,
				status: status || {stream: participant.stream}
			};
		}));
		this.section.querySelector('.rte-nasral-list').replaceChildren(...rows.map(({participant, status}) => this.createCard(participant, status)));
		this.applyExpanded();
		this.placeSection();
	}

	async refresh() {
		if (!this.isEnabled()) {
			this.update();
			return;
		}
		if (this.request) return;
		const controller = new AbortController();
		this.request = controller;
		const timeout = setTimeout(() => controller.abort(), 15000);
		try {
			await this.addon.resolve('addons').loadAddon('reyohoho-emotes-proxy');
			if (controller.signal.aborted || !this.isEnabled()) return;
			const proxy = this.addon.resolve('addon.reyohoho-emotes-proxy');
			await proxy?.ready();
			if (controller.signal.aborted || !this.isEnabled()) return;
			const base = proxy?.getProxyUrl() || '';
			const response = await fetch(base + API_URL, {signal: controller.signal, credentials: 'omit'});
			if (!response.ok) throw new Error(`NASRAL streams HTTP ${response.status}`);
			const participants = parseParticipants(await response.json());
			if (controller.signal.aborted || !this.isEnabled()) return;
			this.renderParticipants(participants);
			if (!participants.length) return;
			const logins = participants.filter(p => !p.url).map(p => p.login);
			const twitchInfo = async () => {
				if (!logins.length) return {};
				try {
					const {data} = await this.addon.apollo.client.query({
						query: QUERY,
						variables: {logins},
						fetchPolicy: 'network-only',
						context: {fetchOptions: {signal: controller.signal}, queryDeduplication: false}
					});
					return Object.fromEntries((data?.users || []).filter(u => u?.login).map(u => [u.login.toLowerCase(), u]));
				} catch (error) {
					if (!controller.signal.aborted) this.addon.log.warn('NASRAL Twitch status unavailable', error);
					return {};
				}
			};
			const statuses = await twitchInfo();
			if (controller.signal.aborted || !this.isEnabled()) return;
			this.renderParticipants(participants, statuses);
		} catch (error) {
			if (!controller.signal.aborted) this.addon.log.warn('NASRAL streams unavailable', error);
		} finally {
			clearTimeout(timeout);
			if (this.request === controller) this.request = null;
		}
	}
}
