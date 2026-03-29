const {
	SlashCommandBuilder,
	PermissionFlagsBits,
	EmbedBuilder
} = require('discord.js');

const onboardingDb = require('./store');

const COORD_ROLE_NAMES = [
	'Trial Gang Coordinator',
	'Gang Coordinator',
	'Senior Gang Coordinator',
	'Lead Gang Coordinator'
];

async function removeCoordinatorRoles(member, guild) {
	const rolesToRemove = COORD_ROLE_NAMES
		.map(roleName => guild.roles.cache.find(role => role.name === roleName))
		.filter(Boolean)
		.filter(role => member.roles.cache.has(role.id));

	for (const role of rolesToRemove) {
		await member.roles.remove(role, 'Offboarded from coordinator team');
	}
}

async function sendLog(guild, { targetUser, actorUser }) {
	const logChannel = guild.channels.cache.find(
		channel => channel.name === 'coord-logs' && channel.isTextBased()
	);

	if (logChannel) {
		const logEmbed = new EmbedBuilder()
			.setTitle('Coordinator Offboarding Log')
			.setColor(0xb43434)
			.addFields(
				{ name: 'Action', value: 'Offboarded', inline: true },
				{ name: 'User', value: `${targetUser}`, inline: true },
				{ name: 'Discord ID', value: targetUser.id, inline: true },
				{ name: 'Status', value: 'Removed from coordinator database and rank roles.', inline: false },
				{ name: 'Performed By', value: `${actorUser}`, inline: true }
			)
			.setTimestamp();

		await logChannel.send({ embeds: [logEmbed] });
	}
}

function toChoiceLabel(username, rank) {
	const base = `( ${username} ) - ( ${rank || 'Unknown Rank'} )`;
	return base.length <= 100 ? base : `${base.slice(0, 97)}...`;
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('offboard')
		.setDescription('Offboard a coordinator and remove their tracking data.')
		.addStringOption(option =>
			option
				.setName('user')
				.setDescription('Coordinator from database to offboard')
				.setAutocomplete(true)
				.setRequired(true)
		),

	async autocomplete(interaction) {
		const focused = interaction.options.getFocused().toLowerCase();
		const entries = [...onboardingDb.entries()];
		const options = [];

		for (const [userId, record] of entries) {
			const rank = record?.rank || 'Unknown Rank';
			const username = record?.discordUsername || userId;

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

		await interaction.deferReply();

		const targetUserId = interaction.options.getString('user', true);
		const targetUserMention = `<@${targetUserId}>`;

		if (!onboardingDb.has(targetUserId)) {
			await interaction.editReply({
				content: `${targetUserMention} is not currently onboarded.`,
				embeds: []
			});
			return;
		}

		try {
			const guild =
				interaction.client.guilds.cache.get(interaction.guildId) || interaction.guild;

			if (!guild) {
				throw new Error('Unable to resolve guild from client cache.');
			}

			onboardingDb.delete(targetUserId);

			let member = guild.members.cache.get(targetUserId);
			if (!member) {
				try {
					member = await guild.members.fetch(targetUserId);
				} catch {
					member = null;
				}
			}

			if (member) {
				await removeCoordinatorRoles(member, guild);
			}

			const embed = new EmbedBuilder()
				.setTitle('User Offboarded')
				.setColor(0xb43434)
				.addFields(
					{ name: 'User', value: targetUserMention, inline: true },
					{ name: 'Status', value: 'Removed from coordinator database and roles.', inline: true }
				)
				.setTimestamp();

			await interaction.editReply({ embeds: [embed] });
			await sendLog(guild, {
				targetUser: { id: targetUserId, toString: () => targetUserMention },
				actorUser: interaction.user
			});
		} catch (error) {
			console.error('Offboard command failed:', error);

			if (interaction.replied || interaction.deferred) {
				await interaction.editReply({
					content: 'Failed to offboard that user. Check role hierarchy and bot permissions.',
					embeds: []
				});
				return;
			}

			await interaction.reply({
				content: 'Failed to offboard that user. Check role hierarchy and bot permissions.',
				ephemeral: true
			});
		}
	}
};
