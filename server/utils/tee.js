// server/utils/tee.js
// Tee choice for a tournament sign-up. Stored on the registration as `tee`:
// "Blue" (default), "White" (60+) or "Red" (70+). The ages are guidance only.
// Registrations made before tees existed have no `tee` field.

const TEE_OPTIONS = ['Blue', 'White', 'Red'];
const DEFAULT_TEE = 'Blue';

/**
 * Turn any tee value into "Blue", "White" or "Red". Accepts "white",
 * "White Tee", "White Tee (60+)", etc. Anything else (including empty)
 * becomes the default, Blue.
 */
function normalizeTee(value) {
    const text = String(value ?? '').trim().toLowerCase();
    const match = TEE_OPTIONS.find(t => text === t.toLowerCase() || text.startsWith(t.toLowerCase() + ' '));
    return match || DEFAULT_TEE;
}

/**
 * Like normalizeTee, but an empty value stays empty (for imports and admin
 * edits of older registrations that never had a tee).
 */
function normalizeTeeOrEmpty(value) {
    const text = String(value ?? '').trim();
    return text ? normalizeTee(text) : '';
}

// Whole years between a "YYYY-MM-DD" birthdate and `today` (null if unknown)
function ageOn(birthdate, today = new Date()) {
    const { normalizeBirthdate } = require('./birthdate');
    const normalized = normalizeBirthdate(birthdate);
    if (!normalized) return null;
    const [y, m, d] = normalized.split('-').map(Number);
    let age = today.getFullYear() - y;
    const hadBirthday = (today.getMonth() + 1) > m || ((today.getMonth() + 1) === m && today.getDate() >= d);
    if (!hadBirthday) age -= 1;
    return age;
}

/**
 * Tees a player may choose, by age today:
 *   under 60 -> Blue only; 60-69 -> Blue, White; 70+ -> Blue, White, Red.
 * Unknown birthdate -> all three.
 */
function allowedTeesForBirthdate(birthdate, today = new Date()) {
    const age = ageOn(birthdate, today);
    if (age === null) return [...TEE_OPTIONS];
    if (age >= 70) return ['Blue', 'White', 'Red'];
    if (age >= 60) return ['Blue', 'White'];
    return ['Blue'];
}

function normalizeName(value) {
    return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Find the member a sign-up's player is: the name must match AND the email
 * or GHIN must match the same member (same rule as the board member price).
 * Returns the member, or null if there's no such member.
 */
async function findMemberForPlayer(db, player) {
    const name = normalizeName(player && player.name);
    if (!name) return null;
    const email = String(player.email ?? '').trim().toLowerCase();
    const ghin = parseInt(String(player.ghin ?? '').replace(/\D/g, ''), 10);

    const or = [];
    if (email) or.push({ email: { $regex: `^${escapeRegex(email)}$`, $options: 'i' } });
    if (!Number.isNaN(ghin)) or.push({ ghin: ghin }, { ghin: String(ghin) }); // number or older text
    if (or.length === 0) return null;

    const candidates = await db.collection('members')
        .find({ $or: or }, { projection: { firstName: 1, lastName: 1, email: 1, ghin: 1, birthdate: 1 } })
        .toArray();
    return candidates.find(m => normalizeName(`${m.firstName || ''} ${m.lastName || ''}`) === name) || null;
}

/**
 * Tees the given player may choose. Players who aren't a known member, or
 * whose birthdate isn't saved, may choose any tee.
 */
async function allowedTeesForPlayer(db, player, today = new Date()) {
    const member = await findMemberForPlayer(db, player);
    return allowedTeesForBirthdate(member ? member.birthdate : null, today);
}

/**
 * A registration's tee for player 1-4: "Blue" | "White" | "Red", or '' if
 * not known. Each player now has their own `tee`; registrations made before
 * that had one `tee` for the whole sign-up, which was Player 1's.
 */
function teeForPlayer(registration, playerNumber) {
    const player = registration && registration[`player${playerNumber}`];
    const own = normalizeTeeOrEmpty(player && player.tee);
    if (own) return own;
    if (playerNumber === 1 && player) return normalizeTeeOrEmpty(registration.tee);
    return '';
}

// Message for a tee the player isn't old enough for
function teeNotAllowedMessage(tee, playerName) {
    const who = playerName ? ` for ${playerName}` : '';
    const rule = tee === 'Red' ? 'players 70 and older' : 'players 60 and older';
    return `${tee} Tee is only available to ${rule}, so it can't be used${who}.`;
}

module.exports = {
    TEE_OPTIONS,
    DEFAULT_TEE,
    normalizeTee,
    normalizeTeeOrEmpty,
    ageOn,
    allowedTeesForBirthdate,
    allowedTeesForPlayer,
    findMemberForPlayer,
    teeNotAllowedMessage,
    teeForPlayer
};
