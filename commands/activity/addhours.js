const {
	SlashCommandBuilder,
	PermissionFlagsBits,
	EmbedBuilder,
	MessageFlags
} = require('discord.js');

const onboardingDb = require('../onboarding/store');
const { normalizeRecord } = require('../../scheduler/evaluation');
const { logHoursUpdate } = require('../../utils/logHours');

function buildCoordinatorChoices(focused = '') {
	const query = focused.toLowerCase();

	return [...onboardingDb.entries()]
		.map(([discordId, record]) => {
			const username = record?.discordUsername || 'unknown';
			const rank = record?.rank || 'Unknown Rank';
			return {
				name: `( ${username} ) - ${rank}`,
				value: discordId,
				search: `${username} ${rank}`.toLowerCase()
			};
		})
		.filter(item => !query || item.search.includes(query))
		.slice(0, 25)
		.map(({ name, value }) => ({ name, value }));
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('addhours')
		.setDescription('Add non-category hours to a coordinator.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
		.addStringOption(option =>
			option
				.setName('user')
				.setDescription('Coordinator user')
				.setAutocomplete(true)
				.setRequired(true)
		)
		.addNumberOption(option =>
			option
				.setName('amount')
				.setDescription('Hours to add')
				.setRequired(true)
				.setMinValue(0.1)
		),

	async autocomplete(interaction) {
		const focused = interaction.options.getFocused().trim();
		await interaction.respond(buildCoordinatorChoices(focused));
	},

	async execute(interaction) {
		if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles)) {
			await interaction.reply({
				content: 'You need the Manage Roles permission to use this command.',
				flags: MessageFlags.Ephemeral
			});
			return;
		}

		const targetUserId = interaction.options.getString('user', true);
		const amount = interaction.options.getNumber('amount', true);

		if (!onboardingDb.has(targetUserId)) {
			await interaction.reply({
				content: `<@${targetUserId}> is not currently onboarded.`,
				flags: MessageFlags.Ephemeral
			});
			return;
		}

		try {
			const record = normalizeRecord(onboardingDb.get(targetUserId), targetUserId);
			const oldData = {
				totalHours: record.totalHours,
				categoryHours: record.categoryHours
			};
			record.totalHours = Math.round((record.totalHours + amount) * 100) / 100;
			onboardingDb.set(targetUserId, record);
			await logHoursUpdate(interaction.client, interaction, targetUserId, oldData, record);

			const embed = new EmbedBuilder()
				.setTitle('Hours Updated')
				.setColor(0x2f5aa8)
				.addFields(
					{ name: 'User', value: `<@${targetUserId}>`, inline: true },
					{ name: 'Hours Added', value: `${amount}`, inline: true },
					{ name: 'Total Hours', value: `${record.totalHours}`, inline: true },
					{ name: 'Category Hours', value: `${record.categoryHours}`, inline: true }
				)
				.setTimestamp();

			await interaction.reply({ embeds: [embed] });
		} catch (error) {
			console.error('addhours command failed:', error);
			await interaction.reply({
				content: 'Failed to update hours for that user.',
				flags: MessageFlags.Ephemeral
			});
		}
	}
};
