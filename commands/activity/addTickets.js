const {
	SlashCommandBuilder,
	PermissionFlagsBits,
	EmbedBuilder,
	MessageFlags
} = require('discord.js');

const onboardingDb = require('../onboarding/store');
const { normalizeRecord } = require('../../scheduler/evaluation');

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
		.setName('addtickets')
		.setDescription('Add ticket count to a coordinator.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
		.addStringOption(option =>
			option
				.setName('user')
				.setDescription('Coordinator user')
				.setAutocomplete(true)
				.setRequired(true)
		)
		.addIntegerOption(option =>
			option
				.setName('amount')
				.setDescription('Tickets to add')
				.setRequired(true)
				.setMinValue(1)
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
		const amount = interaction.options.getInteger('amount', true);

		if (!onboardingDb.has(targetUserId)) {
			await interaction.reply({
				content: `<@${targetUserId}> is not currently onboarded.`,
				flags: MessageFlags.Ephemeral
			});
			return;
		}

		try {
			const record = normalizeRecord(onboardingDb.get(targetUserId), targetUserId);
			record.tickets += amount;
			onboardingDb.set(targetUserId, record);

			const embed = new EmbedBuilder()
				.setTitle('Tickets Updated')
				.setColor(0x2f5aa8)
				.addFields(
					{ name: 'User', value: `<@${targetUserId}>`, inline: true },
					{ name: 'Tickets Added', value: `${amount}`, inline: true },
					{ name: 'Total Tickets', value: `${record.tickets}`, inline: true }
				)
				.setTimestamp();

			await interaction.reply({ embeds: [embed] });
		} catch (error) {
			console.error('addtickets command failed:', error);
			await interaction.reply({
				content: 'Failed to update tickets for that user.',
				flags: MessageFlags.Ephemeral
			});
		}
	}
};
