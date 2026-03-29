const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  MessageFlags
} = require('discord.js');

const onboardingDb = require('./store');
const { DEFAULT_JOB } = require('./store');

const DEFAULT_RANK = 'Trial Gang Coordinator';

function parseHireDate(input) {
  const match = input.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;

  const [, month, day, year] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return date;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('instate')
    .setDescription('Manually add a coordinator with a custom hire date.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addUserOption(option =>
      option
        .setName('user')
        .setDescription('Coordinator to instate')
        .setRequired(true)
    )
    .addStringOption(option =>
      option
        .setName('hire_date')
        .setDescription('Hire/start date in MM/DD/YYYY format')
        .setRequired(true)
    )
    .addStringOption(option =>
      option
        .setName('rank')
        .setDescription('Starting rank (defaults to Trial Gang Coordinator)')
        .setRequired(false)
        .addChoices(
          { name: 'Trial Gang Coordinator', value: 'Trial Gang Coordinator' },
          { name: 'Gang Coordinator',        value: 'Gang Coordinator' },
          { name: 'Senior Gang Coordinator', value: 'Senior Gang Coordinator' },
          { name: 'Lead Gang Coordinator',   value: 'Lead Gang Coordinator' }
        )
    )
    .addStringOption(option =>
      option
        .setName('promo_date')
        .setDescription('Promotion date in MM/DD/YYYY format (logs record as promo)')
        .setRequired(false)
    )
    .addStringOption(option =>
      option
        .setName('insidement_date')
        .setDescription('Legacy option (use promo_date instead)')
        .setRequired(false)
    ),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({
        content: 'You need the Administrator permission to use this command.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const targetUser = interaction.options.getUser('user', true);
    const hireDateInput = interaction.options.getString('hire_date', true);
    const rank = interaction.options.getString('rank') ?? DEFAULT_RANK;
    const promoDateInput =
      interaction.options.getString('promo_date') ??
      interaction.options.getString('insidement_date');

    if (onboardingDb.has(targetUser.id)) {
      await interaction.editReply({
        content: `${targetUser} already exists in the database.`,
      });
      return;
    }

    const parsedDate = parseHireDate(hireDateInput);
    if (!parsedDate) {
      await interaction.editReply({
        content: 'Invalid date format. Use MM/DD/YYYY',
      });
      return;
    }

    let parsedPromoDate = null;
    if (promoDateInput) {
      parsedPromoDate = parseHireDate(promoDateInput);
      if (!parsedPromoDate) {
        await interaction.editReply({
          content: 'Invalid promo date format. Use MM/DD/YYYY',
        });
        return;
      }
    }

    try {
      const startDate = parsedDate.toISOString().slice(0, 10);
      const promoDate = parsedPromoDate
        ? parsedPromoDate.toISOString().slice(0, 10)
        : null;
      const entryType = promoDate ? 'promo' : 'instate';

      onboardingDb.set(targetUser.id, {
        discordId: targetUser.id,
        discordUsername: targetUser.username,
        rank,
        job: DEFAULT_JOB,
        startDate,
        promoDate,
        entryType,
        tickets: 0,
        totalHours: 0,
        categoryHours: 0,
        notes: promoDate
          ? [`Promo record created on ${promoDate}`]
          : []
      });

      const embed = new EmbedBuilder()
        .setTitle('Coordinator Instated')
        .setColor(0x2b9e44)
        .addFields(
          { name: 'User', value: `${targetUser}`, inline: true },
          { name: 'Rank', value: rank, inline: true },
          { name: 'Start Date', value: startDate, inline: true },
          { name: 'Logged As', value: entryType, inline: true },
          {
            name: 'Promotion Date',
            value: promoDate ?? 'Not provided',
            inline: true
          }
        )
        .setTimestamp();

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      console.error('instate command failed:', error);

      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({
          content: 'Failed to instate that user.'
        });
        return;
      }

      await interaction.reply({
        content: 'Failed to instate that user.',
        flags: MessageFlags.Ephemeral
      });
    }
  }
};
