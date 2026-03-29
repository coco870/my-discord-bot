const CONSOLE_CHANNEL_ID = '1487565832740409375';
const MAX_LENGTH = 1900;

const LEVEL_PREFIX = {
  log:   '📄',
  warn:  '⚠️',
  error: '❌'
};

function formatArgs(args) {
  return args
    .map(arg => {
      if (arg instanceof Error) {
        return `${arg.message}\n${arg.stack ?? ''}`.trim();
      }
      if (typeof arg === 'object' && arg !== null) {
        try {
          return JSON.stringify(arg, null, 2);
        } catch {
          return String(arg);
        }
      }
      return String(arg);
    })
    .join(' ');
}

function chunk(text) {
  const chunks = [];
  for (let i = 0; i < text.length; i += MAX_LENGTH) {
    chunks.push(text.slice(i, i + MAX_LENGTH));
  }
  return chunks;
}

function patchConsole(client) {
  const originals = {
    log:   console.log.bind(console),
    warn:  console.warn.bind(console),
    error: console.error.bind(console)
  };

  async function relay(level, args) {
    const text = formatArgs(args);
    const prefix = LEVEL_PREFIX[level];

    const channel = client.channels?.cache?.get(CONSOLE_CHANNEL_ID);
    if (!channel?.isTextBased()) return;

    for (const part of chunk(text)) {
      try {
        await channel.send(`\`\`\`\n${prefix} [${level.toUpperCase()}] ${part}\n\`\`\``);
      } catch {
        // Avoid infinite loop if the send itself fails.
      }
    }
  }

  for (const level of ['log', 'warn', 'error']) {
    console[level] = (...args) => {
      originals[level](...args);
      relay(level, args);
    };
  }
}

module.exports = { patchConsole };
