import {favoriteUrl, PLATFORMS} from './channels.js';
import {PLATFORM_ICONS} from './icons/platforms.js';

const {createElement} = FrankerFaceZ.utilities.dom;
const VISIBLE_LIMIT = 5;
const viewers = new Intl.NumberFormat(document.documentElement.lang || undefined);

function createCard(addon, channel, status) {
	const {login, platform} = channel;
	const external = platform !== 'twitch';
	const label = PLATFORMS[platform].label;
	const name = status?.displayName || channel.displayName;
	const avatar = status?.profileImageURL || channel.avatar;
	const stream = status?.stream;
	const offline = stream === null;
	const count = stream?.viewersCount == null ? '' : viewers.format(stream.viewersCount);
	let subtitle;
	if (!status) subtitle = '…';
	else if (status.stale) subtitle = addon.t('favorites.stale', 'Outdated status');
	else if (offline) subtitle = addon.t('favorites.offline', 'Offline');
	else if (stream) subtitle = stream.game?.displayName || '';
	else subtitle = addon.t('favorites.unknown', 'Status unavailable');

	const fallback = <span className="rte-favorite-channels-card__avatar-img rte-channel-avatar-fallback" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>;
	const link = (
		<a className="rte-favorite-channels-card" href={external ? favoriteUrl(channel) : '/' + login}
			aria-label={[name, label, subtitle, count].filter(Boolean).join(' · ')}>
			<div className={'rte-favorite-channels-card__avatar' +
				(stream ? ' rte-favorite-channels-card__avatar--live' : '') + (offline ? ' rte-favorite-avatar--offline' : '')}>
				{avatar ? <img className="rte-favorite-channels-card__avatar-img" alt="" referrerPolicy="no-referrer"
					onError={e => e.currentTarget.replaceWith(fallback)} src={avatar} /> : fallback}
				{external && <img className="rte-favorite-platform-icon" data-platform={platform}
					alt={label} draggable={false} src={PLATFORM_ICONS[platform]} />}
			</div>
			<div className="rte-favorite-channels-card__info">
				<div className="rte-favorite-channels-card__name-row">
					<p className="rte-favorite-channels-card__name">{name}</p>
					{stream && <div className="rte-favorite-channels-card__viewers">
						<span className="rte-favorite-channels-card__live-dot" /><span>{count}</span>
					</div>}
				</div>
				<p className={'rte-favorite-channels-card__subtitle' + (offline ? ' rte-favorite-channels-card__subtitle--offline' : '')}>{subtitle}</p>
			</div>
		</a>
	);
	if (external) {
		link.target = '_blank';
		link.rel = 'noopener noreferrer';
		link.title = [name + ' · ' + label, stream?.title, status?.stale && subtitle].filter(Boolean).join('\n');
	} else {
		link.dataset.rteFavoriteLogin = login;
		if (stream) {
			link.dataset.rteStreamTitle = stream.title || name;
			if (!addon.sidebarPreview.enabled) link.title = link.dataset.rteStreamTitle;
		} else link.title = name + ' · ' + subtitle;
		link.addEventListener('click', event => {
			if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
			try {
				addon.router.push('/' + login);
				event.preventDefault();
			} catch {
				// The link still works before Twitch mounts its router.
			}
		});
	}
	return link;
}

export function createSection(addon) {
	const list = <div className="rte-favorite-channels-sidebar__list" />;
	const more = <button type="button" className="rte-favorite-channels-sidebar__show-more-btn" />;
	const section = (
		<div id="rte-favorite-channels-sidebar" className="rte-favorite-channels-sidebar">
			<div className="rte-favorite-channels-sidebar__header">
				<p className="rte-favorite-channels-sidebar__title" />
			</div>
			{list}{more}
		</div>
	);
	let expanded = false;
	function setExpanded(value) {
		more.hidden = list.childElementCount <= VISIBLE_LIMIT;
		expanded = !more.hidden && value;
		more.setAttribute('aria-expanded', String(expanded));
		more.title = more.textContent = expanded ? addon.t('favorites.less', 'Show less') : addon.t('favorites.more', 'Show more');
		Array.from(list.children).forEach((card, i) => { card.hidden = !expanded && i >= VISIBLE_LIMIT; });
	}
	more.addEventListener('click', () => setExpanded(!expanded));

	function render(rows) {
		section.querySelector('.rte-favorite-channels-sidebar__title').textContent = addon.t('favorites.title', 'Favorites');
		rows.sort((a, b) => {
			const first = a.status?.stream, second = b.status?.stream;
			if (!!first !== !!second) return first ? -1 : 1;
			return (second?.viewersCount || 0) - (first?.viewersCount || 0);
		});
		// A status refresh can reorder links or move the focused channel behind Show more.
		const focused = list.contains(document.activeElement) && document.activeElement.href;
		const cards = rows.map(({channel, status}) => createCard(addon, channel, status));
		list.replaceChildren(...cards);
		setExpanded(expanded);
		if (focused) {
			const card = cards.find(link => link.href === focused);
			(card?.hidden ? more : card)?.focus({preventScroll: true});
		}
	}

	return {section, render};
}
