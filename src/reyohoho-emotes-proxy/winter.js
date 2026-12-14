// The RTE and FFZ builds share the same preference on www.twitch.tv.
const KEY = 'rte.winter-badge.2026';
const START = Date.parse('2026-12-14T00:00:00+03:00');
const END = Date.parse('2027-01-15T00:00:00+03:00');
const ROOT = 'https://ext.rte.net.ru:8443/https://storage.yandexcloud.net/rte/';

export const options = [
	{id: 'frost', url: `${ROOT  }basedge_2026_frost_22be3b8b.webp`},
	{id: 'aurora', url: `${ROOT  }basedge_2026_aurora_e1e5572c.webp`},
	{id: 'candy', url: `${ROOT  }basedge_2026_candy_56fb263a.webp`},
	{id: 'classic', url: `${ROOT  }basedge.webp`},
];

export function isDefaultBadge(url) {
	return /^https:\/\/(?:ext\.rte\.net\.ru(?::8443)?|starege\.rhhhhhhh\.live)\/badge\.webp(?:[?#]|$)/i.test(url);
}

export function activeOption(id, now = Date.now()) {
	if (now < START || now >= END) return null;
	return options.find(option => option.id === id) || options[0];
}

function readChoice() {
	try {
		return window.localStorage.getItem(KEY);
	} catch {
		return null;
	}
}

const listeners = new Set();
let current = activeOption(readChoice());
let timer;

function update(id) {
	const next = activeOption(id);
	if (current === next) return;
	current = next;
	for (const listener of listeners) listener();
}

function onStorage(event) {
	if (event.key === KEY || event.key === null) update(readChoice());
}

function stop() {
	clearTimeout(timer);
	window.removeEventListener('storage', onStorage);
	window.removeEventListener('pageshow', checkTime);
	document.removeEventListener('visibilitychange', checkTime);
}

function checkTime() {
	clearTimeout(timer);
	const now = Date.now();
	update(current?.id ?? readChoice());
	if (now >= END || !listeners.size) return stop();
	// The season lasts longer than the largest safe browser timeout.
	timer = setTimeout(checkTime, Math.min((now < START ? START : END) - now, 2147483647));
}

export const getOption = () => current;

export function subscribe(listener) {
	listeners.add(listener);
	if (listeners.size === 1) {
		window.addEventListener('storage', onStorage);
		window.addEventListener('pageshow', checkTime);
		document.addEventListener('visibilitychange', checkTime);
		current = activeOption(readChoice());
		checkTime();
	}
	return () => {
		listeners.delete(listener);
		if (!listeners.size) stop();
	};
}

export function choose(id) {
	if (!current || !activeOption(id) || !options.some(option => option.id === id)) return;
	try {
		window.localStorage.setItem(KEY, id);
	} catch {
		// Keep the selection for this tab even when persistence is disabled.
	}
	update(id);
}
