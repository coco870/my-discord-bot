const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags
} = require('discord.js');

const onboardingDb = require('../onboarding/store');
const {
  buildEvaluationSummary,
  sendEvaluationEmbed,
  sendRemovalAlert
} = require('../../scheduler/evaluation');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('eval')
    .setDescription('Manually run the coordinator evaluation.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({
        content: 'You need the Administrator permission to use this command.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    if (onboardingDb.size === 0) {
      await interaction.reply({
        content: 'No coordinators are currently onboarded.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const summary = buildEvaluationSummary(onboardingDb, new Date(), { autoRemove: false });
      await sendEvaluationEmbed(interaction.client, summary);
      await sendRemovalAlert(interaction.client, summary);
      await interaction.deleteReply().catch(() => null);
    } catch (error) {
      console.error('eval command failed:', error);
      await interaction.editReply({
        content: 'An error occurred while running the evaluation.'
      });
    }
  }
};
