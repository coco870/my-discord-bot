const {
	SlashCommandBuilder,
	PermissionFlagsBits,
	EmbedBuilder
} = require('discord.js');

const onboardingDb = require('../onboarding/store');

const RANK_ORDER = [
	'Trial Gang Coordinator',
	'Gang Coordinator',
	'Senior Gang Coordinator',
	'Lead Gang Coordinator'
];

const RANK_LOG_CHANNEL_ID = '1487581572671602718';

function ensureRequiredFields(userRecord, discordId) {
	if (!Array.isArray(userRecord.notes)) {
		userRecord.notes = [];
	}

	if (typeof userRecord.tickets !== 'number') {
		userRecord.tickets = 0;
	}

	if (typeof userRecord.games !== 'number') {
		userRecord.games = 0;
	}

	if (typeof userRecord.startDate !== 'string') {
		userRecord.startDate = new Date().toISOString().slice(0, 10);
	}

	if (typeof userRecord.discordId !== 'string') {
		userRecord.discordId = discordId;
	}
}

async function syncRankRoles(member, guild, rankName) {
	const coordRoles = RANK_ORDER
		.map(roleName => guild.roles.cache.find(role => role.name === roleName))
		.filter(Boolean);

	for (const role of coordRoles) {
		if (member.roles.cache.has(role.id)) {
			await member.roles.remove(role, 'Sync coordinator roles after promote command');
		}
	}

	const nextRole = coordRoles.find(role => role.name === rankName);
	if (nextRole && !member.roles.cache.has(nextRole.id)) {
		await member.roles.add(nextRole, 'Promoted coordinator rank');
	}
}

async function sendLog(guild, { targetUser, oldRank, newRank, startDate, actorUser }) {
	const logChannel = await guild.client.channels.fetch(RANK_LOG_CHANNEL_ID).catch(() => null);

	if (logChannel && logChannel.isTextBased()) {
		const logEmbed = new EmbedBuilder()
			.setTitle('Coordinator Promotion Log')
			.setColor(0x2b9e44)
			.addFields(
				{ name: 'Action', value: 'Promoted', inline: true },
				{ name: 'User', value: `${targetUser}`, inline: true },
				{ name: 'Discord ID', value: targetUser.id, inline: true },
				{ name: 'Previous Rank', value: oldRank, inline: true },
				{ name: 'New Rank', value: newRank, inline: true },
				{ name: 'New Start Date', value: startDate, inline: true },
				{ name: 'Performed By', value: `${actorUser}`, inline: true }
			)
			.setTimestamp();

		await logChannel.send({ embeds: [logEmbed] });
	}
}

function toChoiceLabel(username, rank) {
	const text = `( ${username} ) - ${rank || 'Unknown Rank'}`;
	return text.length <= 100 ? text : `${text.slice(0, 97)}...`;
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('promote')
		.setDescription('Promote a coordinator by one rank.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
		.addStringOption(option =>
			option
				.setName('user')
				.setDescription('Coordinator to promote')
				.setAutocomplete(true)
				.setRequired(true)
		),

	async autocomplete(interaction) {
		const focused = interaction.options.getFocused().toLowerCase();
		const entries = [...onboardingDb.entries()];
		const options = [];

		for (const [userId, record] of entries) {
			const rank = record?.rank || 'Unknown Rank';
			const cachedMember = interaction.guild?.members.cache.get(userId);
			const username =
				record?.discordUsername ||
				cachedMember?.user?.username ||
				userId;

			const matches =
				!focused ||
				username.toLowerCase().includes(focused) ||
				rank.toLowerCase().includes(focused) ||
				userId.includes(focused);

			if (!matches) {
				continue;
			}

			options.push({
				name: toChoiceLabel(username, rank),
				value: userId
			});

			if (options.length >= 25) {
				break;
			}
		}

		try {
			await interaction.respond(options);
		} catch (error) {
			if (error?.code !== 10062) {
				throw error;
			}
		}
	},

	async execute(interaction) {
		if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles)) {
			await interaction.reply({
				content: 'You need the Manage Roles permission to use this command.',
				ephemeral: true
			});
			return;
		}

		const targetUserId = interaction.options.getString('user', true);
		const targetUserMention = `<@${targetUserId}>`;
		const userRecord = onboardingDb.get(targetUserId);

		if (!userRecord) {
			await interaction.reply({
				content: `${targetUserMention} is not currently onboarded.`,
				ephemeral: true
			});
			return;
		}

		try {
			const guild =
				interaction.client.guilds.cache.get(interaction.guildId) || interaction.guild;

			if (!guild) {
				throw new Error('Unable to resolve guild from client cache.');
			}

			let member = guild.members.cache.get(targetUserId);
			if (!member) {
				try {
					member = await guild.members.fetch(targetUserId);
				} catch {
					member = null;
				}
			}

			ensureRequiredFields(userRecord, targetUserId);

			const currentRankIndex = RANK_ORDER.indexOf(userRecord.rank);
			if (currentRankIndex === -1) {
				throw new Error(`Unknown rank stored for user ${targetUserId}: ${userRecord.rank}`);
			}

			if (currentRankIndex >= RANK_ORDER.length - 1) {
				await interaction.reply({
					content: 'User is already max rank.',
					ephemeral: true
				});
				return;
			}

			const oldRank = userRecord.rank;
			const newRank = RANK_ORDER[currentRankIndex + 1];
			const newStartDate = new Date().toISOString().slice(0, 10);

			userRecord.rank = newRank;
			userRecord.startDate = newStartDate;
			onboardingDb.set(targetUserId, userRecord);

			if (member) {
				await syncRankRoles(member, guild, newRank);
			}

			const embed = new EmbedBuilder()
				.setTitle('User Promoted')
				.setColor(0x2b9e44)
				.addFields(
					{ name: 'User', value: targetUserMention, inline: true },
					{ name: 'Rank Change', value: `${oldRank} -> ${newRank}`, inline: false },
					{ name: 'New Start Date', value: newStartDate, inline: true },
					{
						name: 'Role Sync',
						value: member
							? 'Updated guild roles.'
							: 'User not in server. Database updated only.',
						inline: false
					}
				)
				.setTimestamp();

			await interaction.reply({ embeds: [embed] });
			await sendLog(guild, {
				targetUser: { id: targetUserId, toString: () => targetUserMention },
				oldRank,
				newRank,
				startDate: newStartDate,
				actorUser: interaction.user
			});
		} catch (error) {
			console.error('Promote command failed:', error);

			if (interaction.replied || interaction.deferred) {
				await interaction.followUp({
					content: 'Failed to promote that user. Check role hierarchy and bot permissions.',
					ephemeral: true
				});
				return;
			}

			await interaction.reply({
				content: 'Failed to promote that user. Check role hierarchy and bot permissions.',
				ephemeral: true
			});
		}
	}
};
