const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  MessageFlags
} = require('discord.js');

const onboardingDb = require('../onboarding/store');
const { JOB_NAMES, normalizeJob } = require('../onboarding/store');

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
    .setName('setjob')
    .setDescription('Set a coordinator job for a user in the database.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption(option =>
      option
        .setName('user')
        .setDescription('Coordinator to update')
        .setAutocomplete(true)
        .setRequired(true)
    )
    .addStringOption(option => {
      option
        .setName('job')
        .setDescription('Coordinator job to assign')
        .setRequired(true);

      for (const jobName of JOB_NAMES) {
        option.addChoices({ name: jobName, value: jobName });
      }

      return option;
    }),

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused().trim();
    await interaction.respond(buildCoordinatorChoices(focused));
  },

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({
        content: 'You need the Administrator permission to use this command.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const targetUserId = interaction.options.getString('user', true);
    const targetUser = `<@${targetUserId}>`;
    const selectedJob = normalizeJob(interaction.options.getString('job', true));
    const existingRecord = onboardingDb.get(targetUserId);

    if (!existingRecord) {
      await interaction.reply({
        content: `${targetUser} is not currently onboarded.`,
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    try {
      const nextRecord = {
        ...existingRecord,
        job: selectedJob
      };

      onboardingDb.set(targetUserId, nextRecord);

      const embed = new EmbedBuilder()
        .setTitle('Coordinator Job Updated')
        .setColor(0x2f5aa8)
        .addFields(
          { name: 'User', value: `${targetUser}`, inline: true },
          { name: 'New Job', value: selectedJob, inline: true }
        )
        .setTimestamp();

      await interaction.reply({ embeds: [embed] });
    } catch (error) {
      console.error('setjob command failed:', error);
      await interaction.reply({
        content: 'Failed to update coordinator job.',
        flags: MessageFlags.Ephemeral
      });
    }
  }
};