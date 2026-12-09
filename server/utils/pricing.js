// server/utils/pricing.js
// Server-side price calculation. The browser shows prices, but the amount
// charged is always recomputed here from the database / fixed product list,
// so a tampered cart cannot change what Stripe charges.

// Keep in sync with public/js/product.js and public/js/new-member-modal.js
const MEMBERSHIP_PRODUCTS = {
    'membership-renewal': { name: 'Membership Renewal', price: 89.00 },
    'new-membership': { name: 'New Membership', price: 109.00 }
};

const CART_OPTION_PRICE = 9.00;
const MAX_ADDITIONAL_PLAYERS = 1; // Player 2 only
const DEFAULT_SIDE_POT_PRICE = 25;
const DEFAULT_ROULETTE_PRICE = 30;

class PricingError extends Error {}

function toNumber(value, fallback) {
    const n = parseFloat(value);
    return Number.isFinite(n) ? n : fallback;
}

function isChecked(value) {
    return value === true || value === 'true';
}

function normalizeName(value) {
    return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeEmail(value) {
    return String(value ?? '').trim().toLowerCase();
}

function normalizeGhin(value) {
    const n = parseInt(String(value ?? '').replace(/\D/g, ''), 10);
    return Number.isNaN(n) ? null : n;
}

/**
 * True if the tournament's Player 1 is a board member. The name must match a
 * board member AND the email or GHIN must match that same member, so typing a
 * board member's name alone doesn't get the board member price.
 */
function isBoardMemberPlayer(form, boardMembers) {
    const name = normalizeName(form.name);
    if (!name) return false;
    const email = normalizeEmail(form.email);
    const ghin = normalizeGhin(form.ghin);

    return boardMembers.some(m => {
        if (normalizeName(`${m.firstName || ''} ${m.lastName || ''}`) !== name) return false;
        const emailMatches = email !== '' && normalizeEmail(m.email) === email;
        const memberGhin = normalizeGhin(m.ghin);
        const ghinMatches = ghin !== null && memberGhin !== null && memberGhin === ghin;
        return emailMatches || ghinMatches;
    });
}

function priceMembership(item) {
    let product = MEMBERSHIP_PRODUCTS[item.productId];
    if (!product) {
        // Older carts may lack productId; match on the product name instead
        product = Object.values(MEMBERSHIP_PRODUCTS).find(p => p.name === item.name);
    }
    if (!product) {
        throw new PricingError('Unknown membership product');
    }
    return { name: product.name, price: product.price, basePrice: product.price };
}

function priceTournament(item, tournament, boardMembers = []) {
    if (!tournament) {
        throw new PricingError('Tournament not found');
    }

    const form = item.form || {};
    const basePrice = toNumber(tournament.price, NaN);
    if (!Number.isFinite(basePrice) || basePrice < 0) {
        throw new PricingError(`Tournament "${tournament.title || tournament.id}" has no valid price`);
    }

    const sidePotPrice = toNumber(tournament.sidePot, DEFAULT_SIDE_POT_PRICE);
    const roulettePrice = toNumber(tournament.roulette, DEFAULT_ROULETTE_PRICE);
    const sidePotEnabled = tournament.sidePotOption !== false;
    const rouletteEnabled = tournament.rouletteOption !== false;

    // Board Member Price (stored in tournament.boardDiscount, whole dollars):
    // if set (> 0), each board member's entry fee is the board price instead of
    // the regular price: Player 1's own entry, and Player 2's entry when
    // Player 1 pays for Player 2. Side pots, roulette and cart are unchanged.
    const boardPrice = parseInt(tournament.boardDiscount, 10);
    const isBoard = (player) => boardPrice > 0 && isBoardMemberPlayer(player, boardMembers);
    const boardPricePlayers = []; // player numbers that got the board price

    let total;
    if (isBoard(form)) {
        total = boardPrice;
        boardPricePlayers.push(1);
    } else {
        total = basePrice;
    }

    if (sidePotEnabled && isChecked(form.sidePots)) total += sidePotPrice;
    if (rouletteEnabled && isChecked(form.roulette)) total += roulettePrice;
    if (tournament.cartOption === true && form.cartOption === 'Cart') total += CART_OPTION_PRICE;

    // Only Player 2 is allowed; extra players (e.g. from an old saved cart)
    // are dropped so they are neither charged nor registered
    const additionalPlayers = Array.isArray(form.additionalPlayers)
        ? form.additionalPlayers.slice(0, MAX_ADDITIONAL_PLAYERS)
        : [];

    additionalPlayers.forEach((player, idx) => {
        if (!player || !String(player.name || '').trim()) return;
        if (idx === 0 && sidePotEnabled && isChecked(player.sidePots)) total += sidePotPrice;
        if (isChecked(player.payForPlayer)) {
            // Player 2's entry fee, paid by Player 1
            if (isBoard(player)) {
                total += boardPrice;
                boardPricePlayers.push(idx + 2);
            } else {
                total += basePrice;
            }
        }
    });

    return {
        name: tournament.title || item.name,
        price: Math.round(total * 100) / 100,
        basePrice,
        boardPriceApplied: boardPricePlayers.length ? boardPrice : 0,
        boardPricePlayers,
        form: { ...form, additionalPlayers }
    };
}

/**
 * Returns a copy of each cart item with name/price/basePrice set from
 * server-side data. Throws PricingError for anything that can't be priced.
 */
async function priceCartItems(cartItems, db) {
    const tournamentIds = [...new Set(
        cartItems
            .filter(i => i && i.type === 'tournament')
            .map(i => String(i.tournamentId || ''))
    )];

    const tournaments = tournamentIds.length
        ? await db.collection('tournaments').find({ id: { $in: tournamentIds } }).toArray()
        : [];
    const byId = new Map(tournaments.map(t => [t.id, t]));

    // Board members are only needed if a tournament in the cart has a board price
    const needsBoard = tournaments.some(t => parseInt(t.boardDiscount, 10) > 0);
    const boardMembers = needsBoard
        ? await db.collection('members')
            .find({ isBoard: true }, { projection: { firstName: 1, lastName: 1, email: 1, ghin: 1 } })
            .toArray()
        : [];

    return cartItems.map(item => {
        if (!item || typeof item !== 'object') {
            throw new PricingError('Invalid cart item');
        }
        let priced;
        if (item.type === 'tournament') {
            priced = priceTournament(item, byId.get(String(item.tournamentId || '')), boardMembers);
        } else if (item.type === 'membership') {
            priced = priceMembership(item);
        } else {
            throw new PricingError('Unknown cart item type');
        }
        return { ...item, ...priced };
    });
}

module.exports = { priceCartItems, PricingError, MEMBERSHIP_PRODUCTS };
