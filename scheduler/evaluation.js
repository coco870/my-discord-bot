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

const MONTHLY_REQUIREMENTS = {
  totalHours: 24,
  categoryHours: 20,
  tickets: 15
};

const SEVERE_INACTIVITY = {
  totalHours: 10,
  tickets: 5
};

const EMBED_FIELD_LIMIT = 1024;

const CLOSE_TO_PROMOTION = {
  totalHours: 18,
  categoryHours: 15,
  tickets: 10,
  requiredDaysRatio: 0.8
};

function pad(value) {
  return String(value).padStart(2, '0');
}

function dateToIsoUTC(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function todayIsoUTC() {
  return dateToIsoUTC(new Date());
}

function parseDateOnlyUTC(isoDate) {
  if (typeof isoDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return null;
  }

  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function normalizeNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return 0;
  }

  return Math.round(num * 100) / 100;
}

function normalizeRecord(record, discordId) {
  const safeRecord = record && typeof record === 'object' ? record : {};

  const normalizedRank = RANK_ORDER.includes(safeRecord.rank)
    ? safeRecord.rank
    : RANK_ORDER[0];

  const normalizedStartDate = parseDateOnlyUTC(safeRecord.startDate)
    ? safeRecord.startDate
    : todayIsoUTC();

  const totalHours = normalizeNumber(safeRecord.totalHours);
  const categoryHoursRaw = normalizeNumber(safeRecord.categoryHours);
  const categoryHours = Math.min(categoryHoursRaw, totalHours);

  const normalizedUsername = typeof safeRecord.discordUsername === 'string'
    ? safeRecord.discordUsername
    : '';

  return {
    ...safeRecord,
    discordId,
    discordUsername: normalizedUsername,
    rank: normalizedRank,
    startDate: normalizedStartDate,
    tickets: normalizeNumber(safeRecord.tickets),
    totalHours,
    categoryHours,
    notes: Array.isArray(safeRecord.notes) ? safeRecord.notes : []
  };
}

function daysInRank(startDateIso, nowDate = new Date()) {
  const start = parseDateOnlyUTC(startDateIso);
  if (!start) {
    return 0;
  }

  const today = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate()));
  const diffMs = today.getTime() - start.getTime();
  return Math.max(0, Math.floor(diffMs / 86400000));
}

function evaluateUser(record, nowDate = new Date()) {
  const normalized = normalizeRecord(record, record.discordId);
  const days = daysInRank(normalized.startDate, nowDate);
  const requiredDays = RANK_DAY_REQUIREMENTS[normalized.rank] ?? Infinity;
  const isMaxRank = normalized.rank === RANK_ORDER[RANK_ORDER.length - 1];

  const meetsTotals = normalized.totalHours >= MONTHLY_REQUIREMENTS.totalHours;
  const meetsCategory = normalized.categoryHours >= MONTHLY_REQUIREMENTS.categoryHours;
  const meetsTickets = normalized.tickets >= MONTHLY_REQUIREMENTS.tickets;

  const severeInactive =
    normalized.totalHours < SEVERE_INACTIVITY.totalHours &&
    normalized.tickets < SEVERE_INACTIVITY.tickets;

  const eligibleForPromotion =
    !isMaxRank && meetsTotals && meetsCategory && meetsTickets && days >= requiredDays;

  const closeRequiredDays = Number.isFinite(requiredDays)
    ? Math.ceil(requiredDays * CLOSE_TO_PROMOTION.requiredDaysRatio)
    : Infinity;

  const closeToPromotion =
    !isMaxRank &&
    !eligibleForPromotion &&
    !severeInactive &&
    normalized.totalHours >= CLOSE_TO_PROMOTION.totalHours &&
    normalized.categoryHours >= CLOSE_TO_PROMOTION.categoryHours &&
    normalized.tickets >= CLOSE_TO_PROMOTION.tickets &&
    days >= closeRequiredDays;

  if (eligibleForPromotion) {
    return {
      type: 'promotion',
      record: normalized,
      daysInRank: days
    };
  }

  if (closeToPromotion) {
    return {
      type: 'close-to-promotion',
      record: normalized,
      daysInRank: days,
      requiredDays
    };
  }

  if (!severeInactive) {
    return {
      type: 'needs-improvement',
      record: normalized,
      daysInRank: days
    };
  }

  return {
    type: 'removal',
    record: normalized,
    daysInRank: days
  };
}

function resetMonthlyCounters(record) {
  record.tickets = 0;
  record.totalHours = 0;
  record.categoryHours = 0;
}

function mention(discordId) {
  return `<@${discordId}>`;
}

function mentionWithJob(discordId, job) {
  return `${mention(discordId)} (${job || 'Unassigned'})`;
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

  // Ensure suffix itself fits within the field limit.
  while (base && `${base}\n${suffix}`.length > EMBED_FIELD_LIMIT) {
    kept.pop();
    base = kept.join('\n');
  }

  return base ? `${base}\n${suffix}` : suffix;
}

function buildEvaluationEmbed(summary) {
  const promotionsText = fitFieldValue(
    summary.promotions.map(item => `${mentionWithJob(item.discordId, item.job)} -> ${item.newRank}`)
  );

  const closeText = fitFieldValue(
    summary.closeToPromotion.map(
      item =>
        `- ${mentionWithJob(item.discordId, item.job)} (Hours: ${item.totalHours}/${MONTHLY_REQUIREMENTS.totalHours} | Category: ${item.categoryHours}/${MONTHLY_REQUIREMENTS.categoryHours} | Tickets: ${item.tickets}/${MONTHLY_REQUIREMENTS.tickets} | Days: ${item.daysInRank}/${item.requiredDays})`
    )
  );

  const needsText = fitFieldValue(
    summary.needsImprovement.map(
      item =>
        `${mentionWithJob(item.discordId, item.job)} (Hours: ${item.totalHours}/${MONTHLY_REQUIREMENTS.totalHours} | Category: ${item.categoryHours}/${MONTHLY_REQUIREMENTS.categoryHours} | Tickets: ${item.tickets}/${MONTHLY_REQUIREMENTS.tickets})`
    )
  );

  const removalsText = fitFieldValue(
    summary.removals.map(item => mentionWithJob(item.discordId, item.job))
  );

  const topPerformersText = fitFieldValue(
    summary.topPerformers.map(item => `${mentionWithJob(item.discordId, item.job)} (${item.totalHours}h)`)
  );

  return new EmbedBuilder()
    .setTitle('📊 Coordinator Evaluations')
    .setColor(0x2f5aa8)
    .addFields(
      { name: '✅ Promotions', value: promotionsText, inline: false },
      { name: '⚠️ Close to Promotion', value: closeText, inline: false },
      { name: '⚠️ Needs Improvement', value: needsText, inline: false },
      { name: '❌ Removals', value: removalsText, inline: false },
      { name: '🏆 Top Performers (Top 3 hours)', value: topPerformersText, inline: false }
    )
    .setTimestamp();
}

const EVAL_CHANNEL_ID = '1487555419835732099';
const REMOVAL_ALERT_CHANNEL_ID = '1487671402164256798';

function buildRemovalAlertEmbed(summary) {
  const removalLines = summary.removals.map(item => {
    return `${mentionWithJob(item.discordId, item.job)} (Hours: ${item.totalHours} | Tickets: ${item.tickets})`;
  });

  const description = [
    '❌ The following coordinators are being flagged for removal due to inactivity:',
    '',
    removalLines.join('\n'),
    '',
    'These users did not meet minimum requirements and should be reviewed.'
  ].join('\n').trim();

  return new EmbedBuilder()
    .setTitle('Coordinator Removals')
    .setColor(0xb43434)
    .setDescription(description)
    .setTimestamp();
}

async function sendEvaluationEmbed(client, summary) {
  const evalChannel = await client.channels.fetch(EVAL_CHANNEL_ID).catch(() => null);

  if (!evalChannel || !evalChannel.isTextBased()) {
    console.warn(`Eval channel ${EVAL_CHANNEL_ID} not found or not text-based.`);
    return;
  }

  await evalChannel.send({ embeds: [buildEvaluationEmbed(summary)] });
}

async function sendRemovalAlert(client, summary) {
  if (!summary.removals.length) {
    return;
  }

  const removalChannel = await client.channels.fetch(REMOVAL_ALERT_CHANNEL_ID).catch(() => null);

  if (!removalChannel || !removalChannel.isTextBased()) {
    console.warn(`Removal alert channel ${REMOVAL_ALERT_CHANNEL_ID} not found or not text-based.`);
    return;
  }

  await removalChannel.send({ embeds: [buildRemovalAlertEmbed(summary)] });
}

function buildEvaluationSummary(dbMap, nowDate = new Date(), options = {}) {
  const { autoRemove = true } = options;

  const entries = [...dbMap.entries()].map(([discordId, record]) => [
    discordId,
    normalizeRecord(record, discordId)
  ]);

  const summary = {
    promotions: [],
    closeToPromotion: [],
    needsImprovement: [],
    removals: [],
    topPerformers: entries
      .map(([, record]) => ({ discordId: record.discordId, totalHours: record.totalHours, job: record.job }))
      .sort((a, b) => b.totalHours - a.totalHours)
      .slice(0, 3)
  };

  for (const [discordId, record] of entries) {
    const result = evaluateUser(record, nowDate);

    if (result.type === 'removal') {
      if (autoRemove) {
        dbMap.delete(discordId);
      }
      summary.removals.push({
        discordId: record.discordId,
        job: record.job,
        totalHours: record.totalHours,
        tickets: record.tickets
      });
      continue;
    }

    if (result.type === 'promotion') {
      const currentRankIndex = RANK_ORDER.indexOf(record.rank);
      const newRank = RANK_ORDER[currentRankIndex + 1] || record.rank;
      record.rank = newRank;
      record.startDate = dateToIsoUTC(nowDate);

      summary.promotions.push({
        discordId: record.discordId,
        job: record.job,
        newRank
      });
    } else if (result.type === 'close-to-promotion') {
      summary.closeToPromotion.push({
        discordId: record.discordId,
        job: record.job,
        totalHours: record.totalHours,
        categoryHours: record.categoryHours,
        tickets: record.tickets,
        daysInRank: result.daysInRank,
        requiredDays: result.requiredDays
      });
    } else {
      summary.needsImprovement.push({
        discordId: record.discordId,
        job: record.job,
        totalHours: record.totalHours,
        categoryHours: record.categoryHours,
        tickets: record.tickets
      });
    }

    resetMonthlyCounters(record);
    dbMap.set(discordId, record);
  }

  return summary;
}

async function runEvaluation(guild, dbMap, nowDate = new Date()) {
  const summary = buildEvaluationSummary(dbMap, nowDate);
  await sendEvaluationEmbed(guild.client, summary);
  await sendRemovalAlert(guild.client, summary);
  return summary;
}

function runMonthlyReset(dbMap) {
  for (const [discordId, record] of dbMap.entries()) {
    const normalized = normalizeRecord(record, discordId);
    resetMonthlyCounters(normalized);
    dbMap.set(discordId, normalized);
  }
}

module.exports = {
  RANK_ORDER,
  RANK_DAY_REQUIREMENTS,
  MONTHLY_REQUIREMENTS,
  normalizeRecord,
  buildEvaluationSummary,
  buildEvaluationEmbed,
  buildRemovalAlertEmbed,
  sendEvaluationEmbed,
  sendRemovalAlert,
  runEvaluation,
  runMonthlyReset,
  dateToIsoUTC
};
