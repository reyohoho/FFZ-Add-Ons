<template>
	<section class="ffz--widget rte-favorites-editor tw-border-t tw-pd-y-1">
		<form class="tw-flex tw-align-items-center" @submit.prevent="add">
			<select :value="parsed ? parsed.platform : platform" @change="platform = $event.target.value; error = ''" class="ffz-select tw-border-radius-medium tw-font-size-6 tw-pd-l-1 tw-pd-r-3 tw-pd-y-05 tw-mg-r-05" style="width:auto" :aria-label="t('addon.reyohoho-tweaks.favorites.platform', 'Platform')">
				<option v-for="(value, id) in platforms" :key="id" :value="id">{{ value.label }}</option>
			</select>
			<input v-model.trim="input" type="text" class="ffz-input tw-border-radius-medium tw-font-size-6 tw-pd-x-1 tw-pd-y-05 tw-flex-grow-1 tw-mg-r-05" style="min-width:0"
				:placeholder="t('addon.reyohoho-tweaks.favorites.login', 'Channel login or link')"
				:aria-label="t('addon.reyohoho-tweaks.favorites.login', 'Channel login or link')" @input="error = ''">
			<button class="tw-button" type="submit" :disabled="!input">
				<span class="tw-button__text">{{ t('addon.reyohoho-tweaks.favorites.submit', 'Add') }}</span>
			</button>
		</form>
		<p v-if="error" class="tw-mg-t-05 tw-c-text-error" role="alert">{{ error }}</p>
		<div v-for="{channel, status} in rows" :key="keyOf(channel)" class="tw-flex tw-align-items-center tw-mg-t-1">
			<div class="rte-favorite-channels-card__avatar tw-mg-r-1" :class="{'rte-favorite-avatar--offline': status && status.stream === null}">
				<img v-if="(status && status.profileImageURL) || channel.avatar" class="rte-favorite-channels-card__avatar-img"
					:src="(status && status.profileImageURL) || channel.avatar" alt="" referrerpolicy="no-referrer">
				<span v-else class="rte-favorite-channels-card__avatar-img rte-channel-avatar-fallback">{{ channel.login[0].toUpperCase() }}</span>
				<img v-if="icons[channel.platform]" class="rte-favorite-platform-icon" :data-platform="channel.platform"
					:src="icons[channel.platform]" :alt="platforms[channel.platform].label">
			</div>
			<a :href="urlOf(channel)" class="tw-flex-grow-1 tw-ellipsis" target="_blank" rel="noopener noreferrer" :title="channel.login">
				{{ (status && status.displayName) || channel.displayName }}
			</a>
			<button class="tw-button tw-button--text" type="button"
				:aria-label="t('addon.reyohoho-tweaks.favorites.remove', 'Remove from Favorites') + ' · ' + platforms[channel.platform].label + ' · ' + channel.login"
				@click="save(channel, false)">
				<span class="tw-button__text ffz-i-trash">{{ t('addon.reyohoho-tweaks.favorites.delete', 'Remove') }}</span>
			</button>
		</div>
	</section>
</template>

<script>
import {PLATFORMS, favoriteKey, favoriteUrl, parseFavorite} from './channels.js';
import {PLATFORM_ICONS} from './icons/platforms.js';

export default {
	props: ['item', 'context'],

	data() {
		return {platforms: PLATFORMS, icons: PLATFORM_ICONS, platform: 'twitch', input: '', error: '', rows: []};
	},

	computed: {
		parsed() {
			return parseFavorite(this.input, this.platform);
		}
	},

	created() {
		this.unsubscribe = this.item.subscribe(rows => { this.rows = rows; });
	},

	beforeDestroy() {
		this.unsubscribe();
	},

	methods: {
		urlOf: favoriteUrl,
		keyOf: favoriteKey,
		add() {
			if (!this.parsed)
				this.error = this.t('addon.reyohoho-tweaks.favorites.invalid', 'Enter a valid channel login or link.');
			else this.save(this.parsed, true);
		},
		save(channel, add) {
			const changed = this.item.change(channel, add);
			if (changed === null)
				this.error = this.t('addon.reyohoho-tweaks.favorites.save-error', 'Could not save Favorites. Please try again.');
			else if (add && !changed)
				this.error = this.t('addon.reyohoho-tweaks.favorites.duplicate', 'This channel is already in Favorites.');
			else {
				if (add) this.input = '';
				this.error = '';
			}
		}
	}
};
</script>
