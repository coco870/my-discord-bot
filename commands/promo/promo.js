const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags
} = require('discord.js');

const onboardingDb = require('../onboarding/store');
const { PREVIEW_CHANNEL_ID } = require('../../scheduler/promoPreview');
const { EmbedBuilder } = require('discord.js');

const RANK_ORDER = [
  'Trial Gang Coordinator',
  'Gang Coordinator',
  'Senior Gang Coordinator',
  'Lead Gang Coordinator'
];

const RANK_DAY_REQUIREMENTS = {
  'Trial Gang Coordinator': 30,
  'Gang Coordinator': 60,
  'Senior Gang Coordinator': 90,
  'Lead Gang Coordinator': Infinity
};

const PROMOTION_REQUIREMENTS = {
  totalHours: 24,
  categoryHours: 20,
  tickets: 15
};

const NEXT_RANK_ROLE = {
  'Gang Coordinator': '<@&1487572621817151518>',
  'Senior Gang Coordinator': '<@&1487572620957323426>',
  'Lead Gang Coordinator': '<@&1487572608970129589>'
};

const PROMO_AUDIT_CHANNEL_ID = '1487872389189472358';
const EMBED_FIELD_LIMIT = 1024;

function pad(n) {
  return String(n).padStart(2, '0');
}

function formatDate(date) {
  return `${pad(date.getUTCMonth() + 1)}/${pad(date.getUTCDate())}/${date.getUTCFullYear()}`;
}

function daysInRank(startDateIso, asOfDate) {
  if (typeof startDateIso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(startDateIso)) {
    return 0;
  }

  const [year, month, day] = startDateIso.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day));
  const today = new Date(Date.UTC(
    asOfDate.getUTCFullYear(),
    asOfDate.getUTCMonth(),
    asOfDate.getUTCDate()
  ));

  return Math.max(0, Math.floor((today.getTime() - start.getTime()) / 86400000));
}

function toSafeNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

function fitFieldValue(lines, emptyValue = 'None') {
  if (!Array.isArray(lines) || lines.length === 0) {
    return emptyValue;
  }

  const kept = [];
  for (const line of lines) {
    const current = kept.join('\n');
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > EMBED_FIELD_LIMIT) {
      break;
    }
    kept.push(line);
  }

  if (kept.length === lines.length) {
    return kept.join('\n');
  }

  const omitted = lines.length - kept.length;
  const suffix = `...and ${omitted} more`;
  let base = kept.join('\n');

  // Ensure suffix fits inside the field limit too.
  while (base && `${base}\n${suffix}`.length > EMBED_FIELD_LIMIT) {
    kept.pop();
    base = kept.join('\n');
  }

  return base ? `${base}\n${suffix}` : suffix;
}

function evaluateUserForPromo(record, evalDate) {
  const rank = record?.rank;
  const rankIndex = RANK_ORDER.indexOf(rank);

  if (rankIndex === -1 || rankIndex >= RANK_ORDER.length - 1) {
    return null;
  }

  const reqDays = RANK_DAY_REQUIREMENTS[rank] ?? Infinity;
  const days = daysInRank(record.startDate, evalDate);

  return {
    rank,
    nextRank: RANK_ORDER[rankIndex + 1],
    meetsHours: toSafeNumber(record.totalHours) >= PROMOTION_REQUIREMENTS.totalHours,
    meetsCategory: toSafeNumber(record.categoryHours) >= PROMOTION_REQUIREMENTS.categoryHours,
    meetsTickets: toSafeNumber(record.tickets) >= PROMOTION_REQUIREMENTS.tickets,
    meetsTime: days >= reqDays
  };
}

function buildPromoData(db, evalDate, overrides) {
  const users = Object.values(db).filter(user => user && typeof user === 'object');

  const buckets = {
    'Lead Gang Coordinator': [],
    'Senior Gang Coordinator': [],
    'Gang Coordinator': []
  };

  const normalQualified = [];
  const overrideQualified = [];
  const overrideBreakdown = {
    hours: [],
    category: [],
    tickets: [],
    time: []
  };

  const eligibilityStats = {
    promotableRanks: 0,
    meetsHours: 0,
    meetsCategory: 0,
    meetsTickets: 0,
    meetsTime: 0,
    meetsHoursAndCategory: 0
  };

  for (const user of users) {
    const result = evaluateUserForPromo(user, evalDate);
    if (!result) {
      continue;
    }

    eligibilityStats.promotableRanks += 1;
    if (result.meetsHours) eligibilityStats.meetsHours += 1;
    if (result.meetsCategory) eligibilityStats.meetsCategory += 1;
    if (result.meetsTickets) eligibilityStats.meetsTickets += 1;
    if (result.meetsTime) eligibilityStats.meetsTime += 1;
    if (result.meetsHours && result.meetsCategory) eligibilityStats.meetsHoursAndCategory += 1;

    const passHours = overrides.hours || result.meetsHours;
    const passCategory = overrides.category || result.meetsCategory;
    const passTickets = overrides.tickets || result.meetsTickets;
    const passTime = overrides.time || result.meetsTime;

    if (!passHours || !passCategory || !passTickets || !passTime || !user.discordId) {
      continue;
    }

    buckets[result.nextRank].push(user.discordId);

    const used = [];
    if (!result.meetsHours && overrides.hours) used.push('hours');
    if (!result.meetsCategory && overrides.category) used.push('category');
    if (!result.meetsTickets && overrides.tickets) used.push('tickets');
    if (!result.meetsTime && overrides.time) used.push('time');

    const mention = `<@${user.discordId}>`;

    if (used.length === 0) {
      normalQualified.push(mention);
      continue;
    }

    overrideQualified.push({
      mention,
      used
    });

    if (used.includes('hours')) overrideBreakdown.hours.push(mention);
    if (used.includes('category')) overrideBreakdown.category.push(mention);
    if (used.includes('tickets')) overrideBreakdown.tickets.push(mention);
    if (used.includes('time')) overrideBreakdown.time.push(mention);
  }

  return {
    buckets,
    normalQualified,
    overrideQualified,
    overrideBreakdown,
    eligibilityStats
  };
}

function willQualifyForPromotion(record, evalDate, overrides) {
  const rank = record?.rank;
  const rankIndex = RANK_ORDER.indexOf(rank);

  if (rankIndex === -1 || rankIndex >= RANK_ORDER.length - 1) {
    return false;
  }

  const reqDays = RANK_DAY_REQUIREMENTS[rank] ?? Infinity;
  const days = daysInRank(record.startDate, evalDate);

  const meetsHours = overrides.hours || toSafeNumber(record.totalHours) >= PROMOTION_REQUIREMENTS.totalHours;
  const meetsCategory = overrides.category || toSafeNumber(record.categoryHours) >= PROMOTION_REQUIREMENTS.categoryHours;
  const meetsTickets = overrides.tickets || toSafeNumber(record.tickets) >= PROMOTION_REQUIREMENTS.tickets;
  const meetsDays = overrides.time || days >= reqDays;

  return meetsHours && meetsCategory && meetsTickets && meetsDays;
}

function buildOverrideLine(overrides) {
  const lines = [];

  if (overrides.hours) lines.push('Hours');
  if (overrides.category) lines.push('Category');
  if (overrides.tickets) lines.push('Tickets');
  if (overrides.time) lines.push('Time');

  if (lines.length === 0) {
    return null;
  }

  return `Overrides active: ${lines.join(', ')}`;
}

function buildPromoMessage(db, evalDate, overrides) {
  const data = buildPromoData(db, evalDate, overrides);
  const buckets = data.buckets;

  const lines = [
    `# Gang Coord Promotions | (${formatDate(evalDate)})`,
    ''
  ];

  const overrideLine = buildOverrideLine(overrides);
  if (overrideLine) {
    lines.push(overrideLine, '');
  }

  const sections = [
    ['Lead Gang Coordinator', 'Lead Gang Coordinator'],
    ['Senior Gang Coordinator', 'Senior Gang Coordinator'],
    ['Gang Coordinator', 'Gang Coordinator']
  ];

  for (const [sectionTitle, rankKey] of sections) {
    lines.push(`**${sectionTitle}**`, '');

    const roleTag = NEXT_RANK_ROLE[rankKey];
    const members = buckets[rankKey];

    if (members.length === 0) {
      lines.push('None', '');
      continue;
    }

    for (const userId of members) {
      lines.push(`<@${userId}> -> ${roleTag}`);
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd();
}

function buildPromoAuditEmbeds(evalDate, overrides, promoData, actorUserId) {
  const activeOverrides = [];
  if (overrides.hours) activeOverrides.push('Hours');
  if (overrides.category) activeOverrides.push('Category');
  if (overrides.tickets) activeOverrides.push('Tickets');
  if (overrides.time) activeOverrides.push('Time');

  const summaryEmbed = new EmbedBuilder()
    .setTitle('Promo Override Audit')
    .setColor(0x136f9c)
    .addFields(
      { name: 'Run Date', value: formatDate(evalDate), inline: true },
      { name: 'Run By', value: `<@${actorUserId}>`, inline: true },
      {
        name: 'Active Overrides',
        value: activeOverrides.length ? activeOverrides.join(', ') : 'None',
        inline: false
      },
      {
        name: 'Counts',
        value: [
          `Standard Qualified: ${promoData.normalQualified.length}`,
          `Override Qualified: ${promoData.overrideQualified.length}`,
          `Total Listed: ${promoData.normalQualified.length + promoData.overrideQualified.length}`
        ].join('\n'),
        inline: false
      }
    )
    .setTimestamp();

  const standardEmbed = new EmbedBuilder()
    .setTitle('Promo Audit - Standard Qualified')
    .setColor(0x2b9e44)
    .setDescription(fitFieldValue(promoData.normalQualified))
    .setTimestamp();

  const overrideEmbed = new EmbedBuilder()
    .setTitle('Promo Audit - Override Qualified')
    .setColor(0xe6a817)
    .addFields(
      {
        name: 'Users',
        value: fitFieldValue(
          promoData.overrideQualified.map(item => `${item.mention} (Overrides: ${item.used.join(', ')})`)
        ),
        inline: false
      },
      { name: 'Hours Override', value: fitFieldValue(promoData.overrideBreakdown.hours), inline: false },
      { name: 'Category Override', value: fitFieldValue(promoData.overrideBreakdown.category), inline: false },
      { name: 'Tickets Override', value: fitFieldValue(promoData.overrideBreakdown.tickets), inline: false },
      { name: 'Time Override', value: fitFieldValue(promoData.overrideBreakdown.time), inline: false }
    )
    .setTimestamp();

  return [summaryEmbed, standardEmbed, overrideEmbed];
}

async function sendPromoAuditLog(client, evalDate, overrides, promoData, actorUserId) {
  const auditChannel = await client.channels.fetch(PROMO_AUDIT_CHANNEL_ID).catch(() => null);

  if (!auditChannel || !auditChannel.isTextBased()) {
    console.warn(`Promo audit channel ${PROMO_AUDIT_CHANNEL_ID} not found or not text-based.`);
    return;
  }

  const embeds = buildPromoAuditEmbeds(evalDate, overrides, promoData, actorUserId);
  await auditChannel.send({ embeds });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('promo')
    .setDescription('Post the promotion preview list from the coordinator database.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addBooleanOption(option =>
      option
        .setName('override_hours')
        .setDescription('Ignore total hours requirement for preview filtering.')
        .setRequired(false)
    )
    .addBooleanOption(option =>
      option
        .setName('override_category')
        .setDescription('Ignore category hours requirement for preview filtering.')
        .setRequired(false)
    )
    .addBooleanOption(option =>
      option
        .setName('override_tickets')
        .setDescription('Ignore tickets requirement for preview filtering.')
        .setRequired(false)
    )
    .addBooleanOption(option =>
      option
        .setName('override_time')
        .setDescription('Ignore days-in-rank requirement for preview filtering.')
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

    if (onboardingDb.size === 0) {
      await interaction.reply({
        content: 'No coordinators are currently onboarded.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const db = typeof onboardingDb.loadDB === 'function' ? onboardingDb.loadDB() : {};
      const overrides = {
        hours: interaction.options.getBoolean('override_hours') ?? false,
        category: interaction.options.getBoolean('override_category') ?? false,
        tickets: interaction.options.getBoolean('override_tickets') ?? false,
        time: interaction.options.getBoolean('override_time') ?? false
      };
      const evalDate = new Date();
      const promoData = buildPromoData(db, evalDate, overrides);

      const targetChannel = await interaction.client.channels.fetch(PREVIEW_CHANNEL_ID).catch(() => null);

      if (!targetChannel || !targetChannel.isTextBased()) {
        await interaction.editReply({
          content: `Could not find the promotions channel (<#${PREVIEW_CHANNEL_ID}>).`
        });
        return;
      }

      const message = buildPromoMessage(db, evalDate, overrides);

      await targetChannel.send({ content: message });
      await sendPromoAuditLog(interaction.client, evalDate, overrides, promoData, interaction.user.id);

      const totalListed = promoData.normalQualified.length + promoData.overrideQualified.length;
      if (totalListed === 0) {
        const stats = promoData.eligibilityStats;
        await interaction.editReply({
          content: [
            `Promotion preview posted in <#${PREVIEW_CHANNEL_ID}> (no matched users).`,
            `Eligible ranks checked: ${stats.promotableRanks}`,
            `Meets Hours: ${stats.meetsHours}`,
            `Meets Category: ${stats.meetsCategory}`,
            `Meets Tickets: ${stats.meetsTickets}`,
            `Meets Time: ${stats.meetsTime}`,
            `Meets Hours+Category: ${stats.meetsHoursAndCategory}`,
            'If you only override time and tickets, users still need to meet hours and category unless those are overridden too.'
          ].join('\n')
        });
        return;
      }

      await interaction.editReply({ content: `Promotion preview posted in <#${PREVIEW_CHANNEL_ID}>.` });
    } catch (error) {
      console.error('promo command failed:', error);
      await interaction.editReply({
        content: 'An error occurred while posting the promotion preview.'
      });
    }
  }
};
