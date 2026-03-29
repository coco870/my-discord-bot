const cron = require('node-cron');

const onboardingDb = require('../commands/onboarding/store');
const { runEvaluation, runMonthlyReset } = require('./evaluation');

const BASE_EVAL_DATE_UTC = new Date(Date.UTC(2026, 2, 22));
const MS_PER_DAY = 86400000;

function asDateOnlyUTC(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function diffDaysFromBase(nowDate) {
  const current = asDateOnlyUTC(nowDate);
  return Math.floor((current.getTime() - BASE_EVAL_DATE_UTC.getTime()) / MS_PER_DAY);
}

async function resolveGuild(client, guildId) {
  if (guildId) {
    return client.guilds.cache.get(guildId) || client.guilds.fetch(guildId);
  }

  const firstGuild = client.guilds.cache.first();
  if (firstGuild) {
    return firstGuild;
  }

  return null;
}

function startEvaluationScheduler(client, options = {}) {
  const { guildId } = options;

  const task = cron.schedule('0 0 * * *', async () => {
    try {
      const now = new Date();
      const guild = await resolveGuild(client, guildId);

      if (!guild) {
        console.warn('Evaluation scheduler skipped: no guild available.');
        return;
      }

      if (now.getUTCDate() === 1) {
        runMonthlyReset(onboardingDb);
        console.log('Monthly coordinator metrics reset completed.');
      }

      const diffDays = diffDaysFromBase(now);
      if (diffDays >= 0 && diffDays % 14 === 0) {
        await runEvaluation(guild, onboardingDb, now);
        console.log('14-day coordinator evaluation completed.');
      }
    } catch (error) {
      console.error('Coordinator evaluation scheduler run failed:', error);
    }
  });

  console.log('Coordinator evaluation scheduler started (daily at 00:00 UTC).');
  return task;
}

module.exports = {
  startEvaluationScheduler,
  diffDaysFromBase,
  BASE_EVAL_DATE_UTC
};
