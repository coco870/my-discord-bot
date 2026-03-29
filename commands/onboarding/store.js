const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'coordinator-db.json');

const JOB_NAMES = [
	'Event Coordinator',
	'Ticket Coordinator',
	'Cartel Coordinator',
	'Militia Coordinator',
	'Motorcycle Club Coordinator',
	'Street Gang Coordinator',
	'Crime Family Coordinator'
];

const DEFAULT_JOB = 'Unassigned';

function normalizeJob(value) {
	if (typeof value !== 'string') {
		return DEFAULT_JOB;
	}

	const trimmed = value.trim();
	if (!trimmed) {
		return DEFAULT_JOB;
	}

	if (JOB_NAMES.includes(trimmed)) {
		return trimmed;
	}

	const withSuffix = trimmed.endsWith('Coordinator')
		? trimmed
		: `${trimmed} Coordinator`;

	return JOB_NAMES.includes(withSuffix) ? withSuffix : DEFAULT_JOB;
}

function normalizeRecord(value) {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return value;
	}

	const legacyPromoDate = typeof value.insidementDate === 'string'
		? value.insidementDate
		: '';

	const normalizedPromoDate = typeof value.promoDate === 'string' && value.promoDate
		? value.promoDate
		: legacyPromoDate;

	const {
		insidementDate,
		...rest
	} = value;

	return {
		discordUsername: '',
		...rest,
		job: normalizeJob(rest.job),
		promoDate: normalizedPromoDate
	};
}

function normalizeMapRecords(dbMap) {
	const normalized = new Map();

	for (const [key, value] of dbMap.entries()) {
		normalized.set(key, normalizeRecord(value));
	}

	return normalized;
}

function mapFromParsed(parsed) {
	if (Array.isArray(parsed)) {
		return new Map(parsed);
	}

	if (parsed && typeof parsed === 'object') {
		return new Map(Object.entries(parsed));
	}

	return new Map();
}

function loadInitialData() {
	try {
		if (!fs.existsSync(DATA_FILE)) {
			return new Map();
		}

		const raw = fs.readFileSync(DATA_FILE, 'utf8');
		if (!raw.trim()) {
			return new Map();
		}

		const parsed = JSON.parse(raw);
		return normalizeMapRecords(mapFromParsed(parsed));
	} catch (error) {
		console.error('Failed to load coordinator DB from disk. Starting with empty data:', error);
		return new Map();
	}
}

function loadDB() {
	try {
		if (!fs.existsSync(DATA_FILE)) {
			return {};
		}

		const raw = fs.readFileSync(DATA_FILE, 'utf8');
		if (!raw.trim()) {
			return {};
		}

		const parsed = JSON.parse(raw);
		const dbMap = normalizeMapRecords(mapFromParsed(parsed));

		return Object.fromEntries(dbMap.entries());
	} catch (error) {
		console.error('Failed to load coordinator DB object from disk:', error);
		return {};
	}
}

function saveData(dbMap) {
	try {
		if (!fs.existsSync(DATA_DIR)) {
			fs.mkdirSync(DATA_DIR, { recursive: true });
		}

		const normalizedMap = normalizeMapRecords(dbMap);
		const serialized = JSON.stringify([...normalizedMap.entries()], null, 2);
		fs.writeFileSync(DATA_FILE, serialized, 'utf8');
	} catch (error) {
		console.error('Failed to persist coordinator DB to disk:', error);
	}
}

const onboardingDb = loadInitialData();
saveData(onboardingDb);

const originalSet = onboardingDb.set.bind(onboardingDb);
onboardingDb.set = (key, value) => {
	const result = originalSet(key, value);
	saveData(onboardingDb);
	return result;
};

const originalDelete = onboardingDb.delete.bind(onboardingDb);
onboardingDb.delete = key => {
	const result = originalDelete(key);
	if (result) {
		saveData(onboardingDb);
	}
	return result;
};

const originalClear = onboardingDb.clear.bind(onboardingDb);
onboardingDb.clear = () => {
	originalClear();
	saveData(onboardingDb);
};

onboardingDb.loadDB = loadDB;

onboardingDb.saveDB = function saveDB(plainObject) {
	const newMap = normalizeMapRecords(new Map(Object.entries(plainObject)));

	// Sync the live Map without triggering the patched clear/set persistence hooks.
	originalClear();
	for (const [key, value] of newMap.entries()) {
		originalSet(key, value);
	}

	saveData(onboardingDb);
};

module.exports = onboardingDb;
module.exports.JOB_NAMES = JOB_NAMES;
module.exports.DEFAULT_JOB = DEFAULT_JOB;
module.exports.normalizeJob = normalizeJob;
