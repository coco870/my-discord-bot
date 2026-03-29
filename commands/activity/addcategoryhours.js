const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  MessageFlags
} = require('discord.js');

const onboardingDb = require('../onboarding/store');
const { normalizeRecord } = require('../../scheduler/evaluation');
const { logHoursUpdate } = require('../../utils/logHours');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('addcategoryhours')
    .setDescription('Add category hours to a coordinator.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addUserOption(option =>
      option
        .setName('user')
        .setDescription('Coordinator user')
        .setRequired(true)
    )
    .addNumberOption(option =>
      option
        .setName('amount')
        .setDescription('Category hours to add')
        .setRequired(true)
        .setMinValue(0.1)
    ),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles)) {
      await interaction.reply({
        content: 'You need the Manage Roles permission to use this command.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const targetUser = interaction.options.getUser('user', true);
    const amount = interaction.options.getNumber('amount', true);

    if (!onboardingDb.has(targetUser.id)) {
      await interaction.reply({
        content: `${targetUser} is not currently onboarded.`,
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    try {
      const record = normalizeRecord(onboardingDb.get(targetUser.id), targetUser.id);
      const oldData = {
        totalHours: record.totalHours,
        categoryHours: record.categoryHours
      };
      record.categoryHours = Math.round((record.categoryHours + amount) * 100) / 100;
      // Category hours are always part of total hours.
      record.totalHours = Math.round((record.totalHours + amount) * 100) / 100;
      onboardingDb.set(targetUser.id, record);
      await logHoursUpdate(interaction.client, interaction, targetUser.id, oldData, record);

      const embed = new EmbedBuilder()
        .setTitle('Category Hours Updated')
        .setColor(0x2f5aa8)
        .addFields(
          { name: 'User', value: `${targetUser}`, inline: true },
          { name: 'Category Hours Added', value: `${amount}`, inline: true },
          { name: 'Total Hours', value: `${record.totalHours}`, inline: true },
          { name: 'Category Hours', value: `${record.categoryHours}`, inline: true }
        )
        .setTimestamp();

      await interaction.reply({ embeds: [embed] });
    } catch (error) {
      console.error('addcategoryhours command failed:', error);
      await interaction.reply({
        content: 'Failed to update category hours for that user.',
        flags: MessageFlags.Ephemeral
      });
    }
  }
};
