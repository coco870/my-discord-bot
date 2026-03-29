const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags
} = require('discord.js');

const onboardingDb = require('../onboarding/store');
const {
  RANK_ORDER,
  RANK_DAY_REQUIREMENTS,
  MONTHLY_REQUIREMENTS,
  normalizeRecord
} = require('../../scheduler/evaluation');

const SEVERE_INACTIVITY = {
  totalHours: 10,
  tickets: 5
};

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

function daysInRank(startDateIso) {
  if (typeof startDateIso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(startDateIso)) {
    return 0;
  }

  const [year, month, day] = startDateIso.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day));
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return Math.max(0, Math.floor((today.getTime() - start.getTime()) / 86400000));
}

function getStatus(record, days, requiredDays) {
  const isMaxRank = record.rank === RANK_ORDER[RANK_ORDER.length - 1];

  const meetsAll =
    record.totalHours >= MONTHLY_REQUIREMENTS.totalHours &&
    record.categoryHours >= MONTHLY_REQUIREMENTS.categoryHours &&
    record.tickets >= MONTHLY_REQUIREMENTS.tickets &&
    (isMaxRank || days >= requiredDays);

  if (meetsAll && !isMaxRank) {
    return { label: 'Eligible for Promotion', color: 0x2b9e44 };
  }

  if (
    record.totalHours < SEVERE_INACTIVITY.totalHours ||
    record.tickets < SEVERE_INACTIVITY.tickets
  ) {
    return { label: 'At Risk', color: 0xb43434 };
  }

  return { label: 'In Progress', color: 0xe6a817 };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stats')
    .setDescription('View a coordinator\'s activity stats and promotion progress.')
    .addStringOption(option =>
      option
        .setName('user')
        .setDescription('Coordinator to look up (defaults to you)')
        .setAutocomplete(true)
        .setRequired(false)
    ),

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused().trim();
    await interaction.respond(buildCoordinatorChoices(focused));
  },

  async execute(interaction) {
    const targetUserId = interaction.options.getString('user') ?? interaction.user.id;
    const raw = onboardingDb.get(targetUserId);

    if (!raw) {
      await interaction.reply({
        content: `<@${targetUserId}> is not currently onboarded.`,
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    try {
      const record = normalizeRecord(raw, targetUserId);
      const days = daysInRank(record.startDate);
      const requiredDays = RANK_DAY_REQUIREMENTS[record.rank] ?? Infinity;
      const requiredDaysDisplay = requiredDays === Infinity ? '—' : String(requiredDays);
      const isMaxRank = record.rank === RANK_ORDER[RANK_ORDER.length - 1];

      const status = getStatus(record, days, requiredDays);

      const timeValue = isMaxRank
        ? `Days: ${days} (Max Rank)`
        : `Days: ${days} / ${requiredDaysDisplay}`;

      const embed = new EmbedBuilder()
        .setTitle('Coordinator Stats')
        .setColor(status.color)
        .addFields(
          { name: 'User', value: `<@${targetUserId}>`, inline: true },
          { name: 'Rank', value: record.rank, inline: true },
          { name: 'Job', value: record.job || 'Unassigned', inline: true },
          { name: '\u200b', value: '\u200b', inline: false },
          { name: '📅 Time in Rank', value: timeValue, inline: false },
          {
            name: '📊 Activity',
            value: [
              `Hours: ${record.totalHours} / ${MONTHLY_REQUIREMENTS.totalHours}`,
              `Category Hours: ${record.categoryHours} / ${MONTHLY_REQUIREMENTS.categoryHours}`,
              `Tickets: ${record.tickets} / ${MONTHLY_REQUIREMENTS.tickets}`
            ].join('\n'),
            inline: false
          },
          { name: '📈 Status', value: status.label, inline: false }
        )
        .setTimestamp();

      await interaction.reply({ embeds: [embed] });
    } catch (error) {
      console.error('stats command failed:', error);
      await interaction.reply({
        content: 'Failed to load stats for that user.',
        flags: MessageFlags.Ephemeral
      });
    }
  }
};
