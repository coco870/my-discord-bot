const {
	SlashCommandBuilder,
	PermissionFlagsBits,
	EmbedBuilder
} = require('discord.js');

const onboardingDb = require('./store');
const { DEFAULT_JOB } = require('./store');

const COORD_ROLE_NAMES = [
	'Trial Gang Coordinator',
	'Gang Coordinator',
	'Senior Gang Coordinator',
	'Lead Gang Coordinator'
];

const DEFAULT_RANK = 'Trial Gang Coordinator';

async function syncRoles(member, guild) {
	const roles = COORD_ROLE_NAMES
		.map(roleName => guild.roles.cache.find(role => role.name === roleName))
		.filter(Boolean);

	const trialRole = roles.find(role => role.name === DEFAULT_RANK);
	const rolesToRemove = roles.filter(role => role.name !== DEFAULT_RANK);

	if (trialRole && !member.roles.cache.has(trialRole.id)) {
		await member.roles.add(trialRole, 'Onboarded as Trial Gang Coordinator');
	}

	for (const role of rolesToRemove) {
		if (member.roles.cache.has(role.id)) {
			await member.roles.remove(role, 'Reset coordinator rank on onboard');
		}
	}
}

async function sendLog(guild, { targetUser, assignedRank, startDate, actorUser }) {
	const logChannel = guild.channels.cache.find(
		channel => channel.name === 'coord-logs' && channel.isTextBased()
	);

	if (logChannel) {
		const logEmbed = new EmbedBuilder()
			.setTitle('Coordinator Onboarding Log')
			.setColor(0x1f8b4c)
			.addFields(
				{ name: 'Action', value: 'Onboarded', inline: true },
				{ name: 'User', value: `${targetUser}`, inline: true },
				{ name: 'Discord ID', value: targetUser.id, inline: true },
				{ name: 'Assigned Rank', value: assignedRank, inline: true },
				{ name: 'Start Date', value: startDate, inline: true },
				{ name: 'Performed By', value: `${actorUser}`, inline: true }
			)
			.setTimestamp();

		await logChannel.send({ embeds: [logEmbed] });
	}
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('onboard')
		.setDescription('Onboard a coordinator into the tracking database.')
		.addUserOption(option =>
			option
				.setName('user')
				.setDescription('The user to onboard')
				.setRequired(true)
		),

	async execute(interaction) {
		if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles)) {
			await interaction.reply({
				content: 'You need the Manage Roles permission to use this command.',
				ephemeral: true
			});
			return;
		}

		await interaction.deferReply();

		const targetUser = interaction.options.getUser('user', true);

		if (onboardingDb.has(targetUser.id)) {
			await interaction.editReply({
				content: `${targetUser} is already onboarded.`,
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

			const member =
				guild.members.cache.get(targetUser.id) || (await guild.members.fetch(targetUser.id));

			const now = new Date();
			const formattedDate = now.toISOString().slice(0, 10);

			onboardingDb.set(targetUser.id, {
				discordId: targetUser.id,
				discordUsername: targetUser.username,
				rank: DEFAULT_RANK,
				job: DEFAULT_JOB,
				HireDate: formattedDate,
				startDate: formattedDate,
				totalHours: 0,
				categoryHours: 0,
				tickets: 0,
				games: 0,
				notes: []
			});

			await syncRoles(member, guild);

			const embed = new EmbedBuilder()
				.setTitle('User Onboarded')
				.setColor(0x2b9e44)
				.addFields(
					{ name: 'User', value: `${targetUser}`, inline: true },
					{ name: 'Rank Assigned', value: DEFAULT_RANK, inline: true },
					{ name: 'Start Date', value: formattedDate, inline: true }
				)
				.setTimestamp();

			await interaction.editReply({ embeds: [embed] });
			await sendLog(guild, {
				targetUser,
				assignedRank: DEFAULT_RANK,
				startDate: formattedDate,
				actorUser: interaction.user
			});
		} catch (error) {
			console.error('Onboard command failed:', error);

			if (interaction.replied || interaction.deferred) {
				await interaction.editReply({
					content: 'Failed to onboard that user. Check role hierarchy and bot permissions.',
					embeds: []
				});
				return;
			}

			await interaction.reply({
				content: 'Failed to onboard that user. Check role hierarchy and bot permissions.',
				ephemeral: true
			});
		}
	}
};
