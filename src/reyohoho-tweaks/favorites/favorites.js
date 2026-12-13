import {normalizeChannel, parseFavorite} from './channels.js';
import {changeFavorite, FAVORITES_KEY, importFavorites, readFavorites} from './storage.js';
import {createSection} from './sidebar.js';
import {createStatuses} from './statuses.js';
import Editor from './editor.vue';

const {createElement} = FrankerFaceZ.utilities.dom;
const HEADER = '#live-channel-stream-information';
const FOLLOW = 'button[data-a-target="follow-button"], button[data-a-target="unfollow-button"]';

export default class Favorites {
	constructor(addon) {
		this.addon = addon;
		this.enabled = false;
		this.channels = [];
		this.editors = new Set();
		this.statuses = createStatuses(addon.apollo, this.scheduleRender);
		this.sidebar = createSection(addon);
		this.observer = new MutationObserver(this.placeSection);
		this.SideNav = addon.elemental.define('rte-favorites-nav', '#side-nav', null, null, 1);
		this.Header = addon.channelTweaks.ChannelInfo;

		addon.settings.addUI('addon.reyohoho-tweaks.sidebar.manage-favorites', {
			path: 'Add-Ons > ReYohoho Tweaks >> Sidebar',
			title: 'Manage favorite channels',
			sort: 100,
			component: () => Promise.resolve(Editor),
			change: this.change,
			subscribe: render => {
				this.editors.add(render);
				render(this.rows());
				this.refresh();
				return () => this.editors.delete(render);
			}
		});
	}

	start() {
		const provider = this.addon.settings.provider;
		this.channels = importFavorites(provider);
		provider.on('changed', this.listChanged);
		provider.on('set', this.listChanged);
	}

	stop() {
		const provider = this.addon.settings.provider;
		provider.off('changed', this.listChanged);
		provider.off('set', this.listChanged);
	}

	change = (channel, add) => {
		try {
			return changeFavorite(this.addon.settings.provider, channel, add, this.channels);
		} catch (error) {
			// FFZ already shows a storage warning when the local quota is exceeded.
			this.addon.log.warn('Could not save favorites', error);
			return null;
		}
	};

	listChanged = key => {
		if (key !== FAVORITES_KEY) return;
		this.channels = readFavorites(this.addon.settings.provider.get(FAVORITES_KEY));
		this.render();
		this.refresh();
	};

	update() {
		const enabled = this.addon.isOn('sidebar.favorites');
		if (enabled === this.enabled) return;
		this.enabled = enabled;
		if (enabled) {
			this.SideNav.on('mount', this.observeSidebar);
			this.SideNav.on('unmount', this.findSidebar);
			this.SideNav.each(this.observeSidebar);
			this.Header.on('mount', this.updateButton);
			this.Header.on('mutate', this.updateButton);
			this.addon.on('site.router:route', this.updateButton);
			document.addEventListener('visibilitychange', this.refresh);
			this.timer = setInterval(this.refresh, 60000);
			this.render();
			this.refresh();
		} else {
			this.SideNav.off('mount', this.observeSidebar);
			this.SideNav.off('unmount', this.findSidebar);
			this.observer.disconnect();
			this.Header.off('mount', this.updateButton);
			this.Header.off('mutate', this.updateButton);
			this.addon.off('site.router:route', this.updateButton);
			document.removeEventListener('visibilitychange', this.refresh);
			clearInterval(this.timer);
			this.statuses.clear();
			this.sidebar.section.remove();
			this.button?.remove();
			this.render();
		}
	}

	findSidebar = () => {
		this.observer.disconnect();
		this.SideNav.check();
	};

	observeSidebar = nav => {
		this.observer.disconnect();
		this.observer.observe(nav, {childList: true, subtree: true});
		this.placeSection();
		this.refresh();
	};

	placeSection = () => {
		if (!this.enabled || !this.channels.length) return;
		const nav = document.getElementById('side-nav');
		const anchor = nav?.querySelector('#rte-nasral-channels-sidebar') ||
			nav?.querySelector('.followed-side-nav-header')?.closest('.side-nav-section') ||
			nav?.querySelector('.side-nav-section');
		const {section} = this.sidebar;
		// Other extensions can also insert a section before followed channels.
		if (anchor && (section.parentElement !== anchor.parentElement ||
			!(section.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING)))
			anchor.before(section);
	};

	refresh = () => {
		if (!this.enabled) return;
		if (document.hidden || (!document.getElementById('side-nav') && !this.editors.size)) this.statuses.cancel();
		else {
			if (!this.SideNav.first?.isConnected) this.SideNav.check();
			this.statuses.refresh(this.channels);
		}
	};

	rows() {
		return this.channels.map(channel => ({channel, status: this.statuses.get(channel)}));
	}

	scheduleRender = () => {
		if (this.frame == null) this.frame = requestAnimationFrame(this.render);
	};

	render = () => {
		if (this.frame != null) cancelAnimationFrame(this.frame);
		this.frame = null;
		for (const editor of this.editors) editor(this.rows());
		if (!this.enabled) return;
		this.updateButton();
		if (this.channels.length) {
			this.sidebar.render(this.rows());
			this.placeSection();
		} else this.sidebar.section.remove();
	};

	currentChannel() {
		return parseFavorite(location.href) || normalizeChannel({login: this.addon.settings.get('context.channel')});
	}

	inList(channel) {
		return this.channels.some(item => item.platform === 'twitch' && item.login === channel.login);
	}

	updateButton = () => {
		const wrapper = document.querySelector(HEADER)?.querySelector(FOLLOW)?.parentElement;
		const channel = this.currentChannel();
		if (!this.enabled || !wrapper || channel?.platform !== 'twitch') {
			this.button?.remove();
			return;
		}

		if (!this.button) {
			this.button = (
				<div id="rte-favorite-channel-button" className="rte-favorite-channel-button">
					<button type="button" className="rte-favorite-channel-button__btn" onClick={this.toggle}>
						<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false"
							stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
							<path d="M12 2.5l2.9 5.88 6.49.94-4.7 4.58 1.11 6.46L12 17.77 6.2 20.34l1.11-6.46-4.7-4.58 6.49-.94L12 2.5z" />
						</svg>
					</button>
				</div>
			);
		}
		// The Follow wrapper itself may be hidden by FFZ.
		if (wrapper.previousElementSibling !== this.button) wrapper.before(this.button);
		const button = this.button.firstElementChild;
		const active = this.inList(channel);
		if (button.getAttribute('aria-pressed') === String(active)) return;
		button.classList.toggle('rte-favorite-channel-button__btn--active', active);
		button.setAttribute('aria-pressed', String(active));
		button.title = active ? this.addon.t('favorites.remove', 'Remove from Favorites') : this.addon.t('favorites.add', 'Add to Favorites');
		button.setAttribute('aria-label', button.title);
		button.firstElementChild.setAttribute('fill', active ? 'currentColor' : 'none');
	};

	toggle = event => {
		event.preventDefault();
		event.stopPropagation();
		const channel = this.currentChannel();
		if (channel?.platform === 'twitch' && this.change(channel, !this.inList(channel)) === null)
			event.currentTarget.title = this.addon.t('favorites.save-error', 'Could not save Favorites. Please try again.');
	};
}
