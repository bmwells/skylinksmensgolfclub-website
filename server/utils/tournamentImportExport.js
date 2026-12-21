// server/utils/tournamentImportExport.js
// Foursome sheet import/export (.xlsx, .csv, .tsv) for the Foursome Manager.
// A sign-up holds Player 1 and Player 2. For each player the sheet has:
//   Name, Email, Phone, GHIN, Entry Num, Index, Side Pot, Roulette, Tee,
//   Birthdate, MemberId
// Birthdate comes from the member record (export only, so the tee choice can
// be checked against the player's age); import ignores it.
const ExcelJS = require('exceljs');
const { normalizeTeeOrEmpty, teeForPlayer } = require('./tee');

const PLAYER_COUNT = 2;

const BASE_HEADERS = [
    'Foursome Number',
    'Start Time',
    'Payment Amount',
    'Base Price',
    'Created At',
    'Customer Email',
    'Customer Name',
    'Notes'
];

const PLAYER_FIELDS = [
    'Name', 'Email', 'Phone', 'GHIN', 'Entry Num', 'Index',
    'Side Pot', 'Roulette', 'Tee', 'Birthdate', 'MemberId'
];

// "Player1MemberId" has no space, as in older sheets; the rest do
function playerHeader(n, field) {
    return field === 'MemberId' ? `Player${n}MemberId` : `Player${n} ${field}`;
}

const HEADERS = [...BASE_HEADERS];
for (let n = 1; n <= PLAYER_COUNT; n++) {
    PLAYER_FIELDS.forEach(field => HEADERS.push(playerHeader(n, field)));
}

// Header names are matched without spaces or case, so "Payment Amount",
// "PaymentAmount" and "paymentamount" all work.
function normalizeHeader(header) {
    return String(header ?? '').replace(/\s+/g, '').toLowerCase();
}

/**
 * One spreadsheet row (as values in HEADERS order) for a sign-up.
 * `birthdates` is { 1: 'YYYY-MM-DD', 2: ... } for this sign-up ('' if unknown).
 */
function rowValues(entry, index, birthdates = {}) {
    const row = [
        index + 1,
        entry.startTime || '',
        entry.paymentAmount || 0,
        entry.basePrice || 0,
        entry.createdAt ? new Date(entry.createdAt).toISOString() : '',
        entry.customerEmail || '',
        entry.customerName || '',
        entry.notes || ''
    ];
    for (let n = 1; n <= PLAYER_COUNT; n++) {
        const player = entry[`player${n}`];
        if (player) {
            row.push(
                player.name || '',
                player.email || '',
                player.phoneNum || '',
                player.ghin || '',
                player.entryNum || '',
                player.index || '',
                player.sidePot || false,
                player.roulette || false,
                teeForPlayer(entry, n),
                birthdates[n] || '',
                player.memberId ? String(player.memberId) : ''
            );
        } else {
            row.push('', '', '', '', '', '', false, false, '', '', '');
        }
    }
    return row;
}

function isTrue(value) {
    return value === true || String(value ?? '').trim().toLowerCase() === 'true';
}

function text(value) {
    if (value === null || value === undefined) return '';
    return String(value).trim();
}

/**
 * Build a sign-up from one row. `get(header)` returns that column's value
 * (or undefined when the sheet has no such column). Returns null for rows
 * that aren't a foursome: no Foursome Number and no player names (e.g. notes
 * typed below the data).
 */
function registrationFromRow(get) {
    const hasPlayer = [1, 2].some(n => text(get(playerHeader(n, 'Name'))));
    if (!hasPlayer && !text(get('Foursome Number'))) return null;

    const now = new Date();
    const registration = {
        createdAt: now,
        stripeSessionId: '',
        paymentAmount: parseFloat(get('Payment Amount') || 0) || 0,
        basePrice: parseFloat(get('Base Price') || 0) || 0,
        startTime: text(get('Start Time')),
        customerEmail: text(get('Customer Email')),
        customerName: text(get('Customer Name')),
        notes: text(get('Notes')),
        updatedAt: now
    };

    for (let n = 1; n <= PLAYER_COUNT; n++) {
        const name = text(get(playerHeader(n, 'Name')));
        if (!name) {
            registration[`player${n}`] = null;
            continue;
        }
        // Older sheets: "PlayerN Tees", or one "Tee" column that was Player 1's
        const tee = normalizeTeeOrEmpty(get(playerHeader(n, 'Tee'))) ||
                    normalizeTeeOrEmpty(get(playerHeader(n, 'Tees'))) ||
                    (n === 1 ? normalizeTeeOrEmpty(get('Tee')) : '');
        registration[`player${n}`] = {
            name,
            email: text(get(playerHeader(n, 'Email'))),
            phoneNum: text(get(playerHeader(n, 'Phone'))),
            ghin: text(get(playerHeader(n, 'GHIN'))) || null,
            entryNum: text(get(playerHeader(n, 'Entry Num'))) || null,
            index: text(get(playerHeader(n, 'Index'))),
            sidePot: isTrue(get(playerHeader(n, 'Side Pot'))),
            roulette: isTrue(get(playerHeader(n, 'Roulette'))),
            tee,
            memberId: text(get(playerHeader(n, 'MemberId'))) || null
        };
    }
    return registration;
}

/**
 * Parse Excel file data
 * @param {Buffer} fileBuffer - Excel file buffer
 * @returns {Array} Array of sign-up objects
 */
async function parseExcelFile(fileBuffer) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(fileBuffer);

    const worksheet = workbook.worksheets[0];
    const registrations = [];

    const headerIndex = {};
    worksheet.getRow(1).eachCell((cell, colNumber) => {
        headerIndex[normalizeHeader(cell.text)] = colNumber;
    });

    for (let rowNum = 2; rowNum <= worksheet.rowCount; rowNum++) {
        const sheetRow = worksheet.getRow(rowNum);

        let hasData = false;
        sheetRow.eachCell(cell => { if (cell.value !== null && cell.value !== '') hasData = true; });
        if (!hasData) continue;

        // Emails and rich text come back from ExcelJS as objects, so use the
        // cell's text for anything that isn't a plain value
        const get = (header) => {
            const col = headerIndex[normalizeHeader(header)];
            if (!col) return undefined;
            const cell = sheetRow.getCell(col);
            const v = cell.value;
            const isPlain = v === null || ['string', 'number', 'boolean'].includes(typeof v);
            return isPlain ? v : cell.text;
        };

        const registration = registrationFromRow(get);
        if (registration) registrations.push(registration);
    }

    return registrations;
}

/**
 * Split CSV/TSV text into rows of values. Handles quoted values, which may
 * contain the delimiter, "" for a quote, and line breaks.
 */
function parseDelimited(textData, delimiter) {
    const rows = [];
    let row = [];
    let value = '';
    let inQuotes = false;

    for (let i = 0; i < textData.length; i++) {
        const ch = textData[i];
        if (inQuotes) {
            if (ch === '"') {
                if (textData[i + 1] === '"') { value += '"'; i++; }
                else inQuotes = false;
            } else {
                value += ch;
            }
        } else if (ch === '"' && value === '') {
            inQuotes = true;
        } else if (ch === delimiter) {
            row.push(value); value = '';
        } else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && textData[i + 1] === '\n') i++;
            row.push(value); value = '';
            rows.push(row); row = [];
        } else {
            value += ch;
        }
    }
    if (value !== '' || row.length > 0) { row.push(value); rows.push(row); }

    return rows.filter(r => r.some(v => v.trim() !== ''));
}

/**
 * Parse CSV/TSV file data
 * @param {Buffer} fileBuffer - CSV/TSV file buffer
 * @param {string} delimiter - ',' for CSV, '\t' for TSV
 * @returns {Array} Array of sign-up objects
 */
function parseCsvTsvFile(fileBuffer, delimiter) {
    const textData = fileBuffer.toString('utf8').replace(/^\uFEFF/, '');
    const rows = parseDelimited(textData, delimiter);

    if (rows.length < 2) {
        throw new Error('CSV/TSV file is empty or has no data rows');
    }

    const headerIndex = {};
    rows[0].forEach((h, i) => { headerIndex[normalizeHeader(h)] = i; });

    return rows.slice(1)
        .map(values => registrationFromRow(header => {
            const i = headerIndex[normalizeHeader(header)];
            return i === undefined ? undefined : values[i];
        }))
        .filter(Boolean);
}

/**
 * Create Excel workbook from tournament data
 * @param {Array} entries - Tournament entries from database
 * @param {Array} birthdates - per entry, { 1: 'YYYY-MM-DD', 2: ... } (optional)
 * @returns {Promise<Buffer>} Excel file buffer
 */
async function createExcelWorkbook(entries, birthdates = []) {
    if (entries.length === 0) {
        throw new Error('No data to export');
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Skylinks Men\'s Golf Club';
    workbook.created = new Date();

    const worksheet = workbook.addWorksheet('Foursomes');
    worksheet.addRow(HEADERS);
    entries.forEach((entry, index) => {
        worksheet.addRow(rowValues(entry, index, birthdates[index]));
    });

    // Auto-fit columns
    worksheet.columns.forEach(column => {
        let maxLength = 0;
        column.eachCell({ includeEmpty: true }, cell => {
            const columnLength = cell.value ? cell.value.toString().length : 10;
            if (columnLength > maxLength) {
                maxLength = columnLength;
            }
        });
        column.width = Math.min(maxLength + 2, 50);
    });

    return await workbook.xlsx.writeBuffer();
}

/**
 * Create CSV/TSV text from tournament data
 * @param {Array} entries - Tournament entries from database
 * @param {string} delimiter - ',' for CSV, '\t' for TSV
 * @param {Array} birthdates - per entry, { 1: 'YYYY-MM-DD', 2: ... } (optional)
 * @returns {string} CSV/TSV formatted text
 */
function createCsvTsvText(entries, delimiter, birthdates = []) {
    if (entries.length === 0) {
        throw new Error('No data to export');
    }

    // Quote values that contain the delimiter, a quote or a line break
    const escape = (value) => {
        const s = String(value ?? '');
        return (s.includes(delimiter) || s.includes('"') || /[\r\n]/.test(s))
            ? `"${s.replace(/"/g, '""')}"`
            : s;
    };

    let csvData = HEADERS.map(escape).join(delimiter) + '\n';
    entries.forEach((entry, index) => {
        csvData += rowValues(entry, index, birthdates[index]).map(escape).join(delimiter) + '\n';
    });
    return csvData;
}

module.exports = {
    HEADERS,
    PLAYER_COUNT,
    parseExcelFile,
    parseCsvTsvFile,
    createExcelWorkbook,
    createCsvTsvText
};
