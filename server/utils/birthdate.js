// server/utils/birthdate.js
// Member birthdates are stored as plain "YYYY-MM-DD" text (or null when unknown).
// Text avoids time-zone shifts and survives the Member Manager's JSON round trip.

const MIN_YEAR = 1900;
const MIN_AGE_YEARS = 10;

function pad(n) {
    return String(n).padStart(2, '0');
}

// Build "YYYY-MM-DD" from numbers, or null if it isn't a real calendar date.
function fromParts(year, month, day) {
    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
    if (m < 1 || m > 12 || d < 1) return null;
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (d > daysInMonth) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Turn any birthdate input into "YYYY-MM-DD", or null if it is empty or not a
 * real date. Accepts "YYYY-MM-DD" (with or without a time after it),
 * "M/D/YYYY", and Date objects (e.g. Excel date cells, read in UTC).
 */
function normalizeBirthdate(value) {
    if (value === null || value === undefined) return null;

    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return null;
        return fromParts(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
    }

    const text = String(value).trim();
    if (!text) return null;

    let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
    if (match) return fromParts(match[1], match[2], match[3]);

    match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (match) return fromParts(match[3], match[1], match[2]);

    return null;
}

/**
 * Check a birthdate entered at sign-up. Returns an error message, or null if
 * it's fine. Rules: real date, year 1900 or later, at least 10 years old.
 */
function birthdateError(value) {
    const normalized = normalizeBirthdate(value);
    if (!normalized) return 'Birthdate must be a real date';
    const [y, m, d] = normalized.split('-').map(Number);
    if (y < MIN_YEAR) return `Birthdate year must be ${MIN_YEAR} or later`;
    const now = new Date();
    const latest = new Date(Date.UTC(now.getUTCFullYear() - MIN_AGE_YEARS, now.getUTCMonth(), now.getUTCDate()));
    if (Date.UTC(y, m - 1, d) > latest.getTime()) {
        return `Members must be at least ${MIN_AGE_YEARS} years old`;
    }
    return null;
}

// "YYYY-MM-DD" -> "MM/DD/YYYY" for spreadsheets and emails ('' if none)
function formatBirthdate(value) {
    const normalized = normalizeBirthdate(value);
    if (!normalized) return '';
    const [y, m, d] = normalized.split('-');
    return `${m}/${d}/${y}`;
}

module.exports = { normalizeBirthdate, birthdateError, formatBirthdate };
