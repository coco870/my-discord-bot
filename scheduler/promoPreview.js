const cron = require('node-cron');

const onboardingDb = require('../commands/onboarding/store');
const { RANK_ORDER, RANK_DAY_REQUIREMENTS, MONTHLY_REQUIREMENTS } = require('./evaluation');
const { BASE_EVAL_DATE_UTC, diffDaysFromBase } = require('./evalScheduler');

const PREVIEW_CHANNEL_ID = '1487571800702456010';
const DAILY_NOON_CRON = '0 12 * * *';
const MS_PER_DAY = 86400000;

const NEXT_RANK_ROLE = {
  'Gang Coordinator':       '<@&1487572621817151518>',
  'Senior Gang Coordinator': '<@&1487572620957323426>',
  'Lead Gang Coordinator':  '<@&1487572608970129589>'
};

function pad(n) {
  return String(n).padStart(2, '0');
}

function formatDate(date) {
  return `${pad(date.getUTCMonth() + 1)}/${pad(date.getUTCDate())}/${date.getUTCFullYear()}`;
}

function tomorrowUTC(today) {
  return new Date(today.getTime() + MS_PER_DAY);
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

  return Math.max(0, Math.floor((today.getTime() - start.getTime()) / MS_PER_DAY));
}

function willQualifyForPromotion(record, evalDate) {
  const rank = record.rank;
  const rankIndex = RANK_ORDER.indexOf(rank);

  // Max rank cannot be promoted.
  if (rankIndex === -1 || rankIndex >= RANK_ORDER.length - 1) {
    return false;
  }

  const reqDays = RANK_DAY_REQUIREMENTS[rank] ?? Infinity;
  const days = daysInRank(record.startDate, evalDate);

  const meetsHours = (record.totalHours ?? 0) >= MONTHLY_REQUIREMENTS.totalHours;
  const meetsCategory = (record.categoryHours ?? 0) >= MONTHLY_REQUIREMENTS.categoryHours;
  const meetsTickets = (record.tickets ?? 0) >= MONTHLY_REQUIREMENTS.tickets;
  const meetsDays = days >= reqDays;

  return meetsHours && meetsCategory && meetsTickets && meetsDays;
}

function buildPreviewMessage(db, evalDate) {
  const users = Object.values(db).filter(u => u && typeof u === 'object');

  // Buckets keyed by the rank users are being promoted INTO.
  const buckets = {
    'Lead Gang Coordinator':   [],
    'Senior Gang Coordinator': [],
    'Gang Coordinator':        []
  };

  for (const user of users) {
    const rankIndex = RANK_ORDER.indexOf(user.rank);
    if (rankIndex === -1 || rankIndex >= RANK_ORDER.length - 1) continue;

    if (!willQualifyForPromotion(user, evalDate)) continue;

    const nextRank = RANK_ORDER[rankIndex + 1];
    if (buckets[nextRank]) {
      buckets[nextRank].push(user.discordId);
    }
  }

  const lines = [
    `# Gang Coord Promotions | (${formatDate(evalDate)})`,
    ''
  ];

  const sections = [
    ['Lead Gang Coordinator',   'Lead Gang Coordinator'],
    ['Senior Gang Coordinator', 'Senior Gang Coordinator'],
    ['Gang Coordinator',        'Gang Coordinator']
  ];

  for (const [sectionTitle, rankKey] of sections) {
    lines.push(`**${sectionTitle}**`, '');

    const roleTag = NEXT_RANK_ROLE[rankKey];
    const members = buckets[rankKey];

    if (members.length === 0) {
      lines.push('None', '');
    } else {
      for (const userId of members) {
        lines.push(`<@${userId}> → ${roleTag}`);
      }
      lines.push('');
    }
  }

  return lines.join('\n').trimEnd();
}

async function postPromoPreview(client, now) {
  const channel = await client.channels.fetch(PREVIEW_CHANNEL_ID).catch(() => null);

  if (!channel || !channel.isTextBased()) {
    console.warn(`Promo preview skipped: channel ${PREVIEW_CHANNEL_ID} not found or not text-based.`);
    return;
  }

  const db = typeof onboardingDb.loadDB === 'function' ? onboardingDb.loadDB() : {};

  // Promotions are checked against tomorrow's date (the actual eval day).
  const evalDate = tomorrowUTC(now);
  const message = buildPreviewMessage(db, evalDate);

  await channel.send({ content: message });
  console.log('Promotion preview posted for upcoming evaluation.');
}

function startPromoPreviewScheduler(client) {
  const task = cron.schedule(DAILY_NOON_CRON, async () => {
    try {
      const now = new Date();
      const diffDays = diffDaysFromBase(now);

      // Only send the day before an evaluation window (diff % 14 === 13).
      if (diffDays < 0 || diffDays % 14 !== 13) {
        return;
      }

      await postPromoPreview(client, now);
    } catch (error) {
      console.error('Promotion preview scheduler run failed:', error);
    }
  });

  console.log('Promotion preview scheduler started (daily at 12:00 UTC).');
  return task;
}

module.exports = {
  startPromoPreviewScheduler,
  postPromoPreview,
  buildPreviewMessage,
  PREVIEW_CHANNEL_ID
};
