/* ============================================================
   Skylinks Cart JS
   ============================================================ */

const CART_KEY = "skylinks_cart_v1";

// Store images from Image Manager
let imageManagerImages = null;

// Store tooltip state globally
let activeTooltip = null;
let activeTooltipButton = null;

// Prevent concurrent save operations
let isSaving = false;

/* ============================================================
   Helpers
   ============================================================ */
function loadCart() {
    const raw = localStorage.getItem(CART_KEY);
    return raw ? JSON.parse(raw) : [];
}

function saveCart(items) {
    localStorage.setItem(CART_KEY, JSON.stringify(items));
}

function generateId() {
    return 'item_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

// Function to fetch images from Image Manager API
async function fetchImagesFromImageManager() {
    try {
        const response = await fetch('/api/images');
        
        // Check if we got HTML instead of JSON
        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('text/html')) {
            return null;
        }
        
        const images = await response.json();
        if (images && Array.isArray(images)) {
            return images;
        }
        return null;
    } catch (error) {
        return null;
    }
}

// Get image URL from Image Manager data based on product ID
function getImageForProduct(productId, tournamentData = null) {
    if (!imageManagerImages || !Array.isArray(imageManagerImages)) {
        return '';
    }
    
    const imageKeyMap = {
        'new-membership': 'new-membership',
        'membership-renewal': 'membership-renewal',
        'tournament': 'tournament-entry'
    };
    
    const imageKey = imageKeyMap[productId] || 'tournament-entry';
    const imageData = imageManagerImages.find(img => img.id === imageKey);
    
    if (imageData && imageData.imageUrl) {
        return imageData.imageUrl;
    }
    
    if (tournamentData && tournamentData.imageUrl) {
        return tournamentData.imageUrl;
    }
    
    return '';
}

// Phone number formatting function
function formatPhoneNumber(value) {
    const numbers = value.replace(/\D/g, '');
    if (numbers.length === 0) return '';
    if (numbers.length <= 3) return `(${numbers}`;
    if (numbers.length <= 6) return `(${numbers.slice(0, 3)}) ${numbers.slice(3)}`;
    return `(${numbers.slice(0, 3)}) ${numbers.slice(3, 6)}-${numbers.slice(6, 10)}`;
}

// GHIN formatting function - limit to 8 digits only
function setupEditModalGHINFormatting() {
    const ghinInputs = document.querySelectorAll('#edit-modal input[id*="ghin"]');
    ghinInputs.forEach(input => {
        if (input.value) {
            input.value = input.value.replace(/\D/g, '').slice(0, 8);
        }
        input.addEventListener('input', function(e) {
            this.value = this.value.replace(/\D/g, '').slice(0, 8);
        });
        input.addEventListener('keydown', function(e) {
            if ([8, 9, 13, 37, 38, 39, 40, 46].includes(e.keyCode)) {
                return;
            }
            if (!/\d/.test(e.key)) {
                e.preventDefault();
            }
        });
    });
}

// Setup phone formatting for edit modals
function setupEditModalPhoneFormatting() {
    const phoneInputs = document.querySelectorAll('#edit-modal input[id*="phone"]');
    phoneInputs.forEach(input => {
        if (input.value) {
            input.value = formatPhoneNumber(input.value);
        }
        input.addEventListener('input', function(e) {
            const cursorPosition = this.selectionStart;
            const originalLength = this.value.length;
            this.value = formatPhoneNumber(this.value);
            const newLength = this.value.length;
            const lengthDifference = newLength - originalLength;
            const newCursorPosition = cursorPosition + lengthDifference;
            this.setSelectionRange(newCursorPosition, newCursorPosition);
        });
        input.addEventListener('keydown', function(e) {
            if ([8, 9, 13, 37, 38, 39, 40, 46].includes(e.keyCode)) {
                return;
            }
            if (!/\d/.test(e.key) && e.key !== '(' && e.key !== ')' && e.key !== '-' && e.key !== ' ') {
                e.preventDefault();
            }
        });
    });
}

// Function to create and show tooltip
function showTooltip(event, text) {
    const button = event.currentTarget;
    
    if (activeTooltipButton === button && activeTooltip) {
        activeTooltip.remove();
        activeTooltip = null;
        activeTooltipButton = null;
        return;
    }
    
    const existingTooltips = document.querySelectorAll('.tooltip-popup');
    existingTooltips.forEach(tooltip => tooltip.remove());
    
    const tooltip = document.createElement('div');
    tooltip.className = 'tooltip-popup';
    tooltip.textContent = text;
    
    const rect = button.getBoundingClientRect();
    const topPosition = rect.bottom + 10;
    const tooltipWidth = 300;
    const buttonCenter = rect.left + (rect.width / 2);
    const adjustedLeft = Math.max(10, Math.min(buttonCenter - (tooltipWidth / 2), window.innerWidth - tooltipWidth - 10));
    
    tooltip.style.top = `${topPosition}px`;
    tooltip.style.left = `${adjustedLeft}px`;
    
    document.body.appendChild(tooltip);
    
    activeTooltip = tooltip;
    activeTooltipButton = button;
    
    function closeTooltip() {
        if (tooltip.parentNode) {
            tooltip.remove();
            activeTooltip = null;
            activeTooltipButton = null;
        }
        document.removeEventListener('pointerdown', handleOutsideClick, true);
        document.removeEventListener('keydown', handleEscapeKey);
    }
    
    function handleOutsideClick(e) {
        if (!tooltip.contains(e.target) && e.target !== button) {
            closeTooltip();
        }
    }
    
    function handleEscapeKey(e) {
        if (e.key === 'Escape') {
            closeTooltip();
        }
    }
    
    document.addEventListener('pointerdown', handleOutsideClick, true);
    document.addEventListener('keydown', handleEscapeKey);
    setTimeout(closeTooltip, 5000);
    event.stopPropagation();
}

function setupEditModalTooltips() {
    document.querySelectorAll('.info-icon').forEach(icon => {
        const newIcon = icon.cloneNode(true);
        icon.parentNode.replaceChild(newIcon, icon);
        newIcon.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            const tooltipText = this.getAttribute('data-tooltip');
            if (tooltipText) {
                showTooltip(e, tooltipText);
            }
        });
    });
}

/* ============================================================
   Cart clearing function for success page
   ============================================================ */
function clearCartOnSuccessPage() {
    const isSuccessPage = window.location.pathname === '/success' || 
                         window.location.pathname.endsWith('/success') ||
                         window.location.search.includes('session_id=');
    
    if (isSuccessPage) {
        console.log('cart.js: Success page detected, clearing cart...');
        localStorage.removeItem(CART_KEY);
        localStorage.removeItem('skylinks_cart');
        localStorage.removeItem('cart');
        
        setTimeout(() => {
            document.dispatchEvent(new Event('cartUpdated'));
            window.dispatchEvent(new Event('cartUpdated'));
            window.dispatchEvent(new StorageEvent('storage', {
                key: CART_KEY,
                oldValue: 'existing',
                newValue: null,
                storageArea: localStorage
            }));
        }, 10);
        
        setTimeout(() => {
            document.dispatchEvent(new Event('cartUpdated'));
            window.dispatchEvent(new Event('storage'));
        }, 100);
        
        setTimeout(() => {
            document.dispatchEvent(new Event('cartUpdated'));
        }, 500);
        
        return true;
    }
    return false;
}

/* ============================================================
   Add to Cart (from product page popup form)
   ============================================================ */
function addToCart(item) {
    const cart = loadCart();
    cart.push({ id: generateId(), ...item });
    saveCart(cart);
    document.dispatchEvent(new Event('cartUpdated'));
    window.dispatchEvent(new Event('cartUpdated'));
}

/* ============================================================
   Update an item - FIXED: only dispatch events, no direct render
   ============================================================ */
function updateCartItem(id, updatedFields) {
    const cart = loadCart();
    const idx = cart.findIndex(i => i.id === id);
    if (idx !== -1) {
        const existingItem = cart[idx];
        cart[idx] = { 
            ...existingItem,
            ...updatedFields,
            id: existingItem.id,
            roulettePrice: updatedFields.roulettePrice || existingItem.roulettePrice,
            sidePotPrice: updatedFields.sidePotPrice || existingItem.sidePotPrice,
            tournamentId: existingItem.tournamentId,
            productId: existingItem.productId,
            type: existingItem.type,
            name: existingItem.name,
            image: existingItem.image
        };
        
        saveCart(cart);
        console.log('Updated cart item:', cart[idx]);
        console.log('Cart after update:', cart);
        
        // Dispatch events to trigger re-render (listener will call renderCart)
        document.dispatchEvent(new Event('cartUpdated'));
        window.dispatchEvent(new Event('cartUpdated'));
    } else {
        console.error('Item not found in cart:', id);
    }
}

/* ============================================================
   Remove an item
   ============================================================ */
function removeCartItem(itemId) {
    if (!itemId) return;
    let cart = loadCart();
    cart = cart.filter(i => i.id !== itemId);
    saveCart(cart);
    document.dispatchEvent(new Event('cartUpdated'));
    window.dispatchEvent(new Event('cartUpdated'));
}

/* ============================================================
   Render Cart Page
   ============================================================ */
// Tee for each tournament player: "Blue" (default), "White" (60+) or "Red" (70+)
const TEE_VALUES = ['Blue', 'White', 'Red'];
const TEE_LABELS = { Blue: 'Blue Tee', White: 'White Tee (60+)', Red: 'Red Tee (70+)' };
function normalizeTeeValue(value) {
    return TEE_VALUES.includes(value) ? value : 'Blue';
}

// Player 1's dropdown is #tee-select, Player 2's is #tee-select2. The same
// ids are used in the sign-up menu and the cart's Edit Details menu.
function teeSelectFor(playerNumber) {
    return document.getElementById(playerNumber === 2 ? "tee-select2" : "tee-select");
}

// The name, email and GHIN typed in for Player 1 or 2
function teePlayerFromInputs(playerNumber) {
    const suffix = playerNumber === 2 ? '2' : '';
    const read = (field) => document.getElementById(`modal-${field}${suffix}`)?.value.trim() || '';
    return { name: read('name'), email: read('email'), ghin: read('ghin') };
}

// Select a tee; if it isn't one of the options offered, fall back to Blue
function setTeeSelect(value, playerNumber = 1) {
    const teeSelect = teeSelectFor(playerNumber);
    if (!teeSelect) return;
    teeSelect.value = normalizeTeeValue(value);
    if (teeSelect.value !== normalizeTeeValue(value)) teeSelect.value = 'Blue';
}

function fillTeeOptions(teeSelect, tees, selected) {
    teeSelect.innerHTML = '';
    tees.forEach(tee => {
        const option = document.createElement('option');
        option.value = tee;
        option.textContent = TEE_LABELS[tee];
        teeSelect.appendChild(option);
    });
    teeSelect.value = tees.includes(selected) ? selected : 'Blue';
}

// Show all three tees with Blue selected (a fresh sign-up)
function resetTeeOptions() {
    [1, 2].forEach(n => {
        const teeSelect = teeSelectFor(n);
        if (!teeSelect) return;
        teeSelect.dataset.lookup = String(Number(teeSelect.dataset.lookup || 0) + 1); // drop lookups in flight
        fillTeeOptions(teeSelect, TEE_VALUES, 'Blue');
    });
}

// Ask the server which tees a player may choose, by age: under 60 Blue;
// 60-69 Blue and White; 70+, no birthdate saved, or not a member: all three.
// No name yet, or the lookup fails: all three (checkout checks again).
async function fetchAllowedTees(player) {
    if (!player || !String(player.name || '').trim()) return [...TEE_VALUES];
    try {
        const response = await fetch('/api/members/allowed-tees', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: player.name || '',
                email: player.email || '',
                ghin: player.ghin || ''
            })
        });
        if (!response.ok) return [...TEE_VALUES];
        const data = await response.json();
        const tees = Array.isArray(data.tees) ? TEE_VALUES.filter(t => data.tees.includes(t)) : [];
        return tees.length ? tees : [...TEE_VALUES];
    } catch (error) {
        return [...TEE_VALUES];
    }
}

// Rebuild a player's Select Tee list with only the tees they may choose.
// Keeps the current choice if it's still allowed, otherwise Blue. If the
// player is changed again before the answer comes back, the older answer is
// ignored. Returns the allowed tees.
async function refreshTeeOptions(player, playerNumber = 1) {
    const teeSelect = teeSelectFor(playerNumber);
    if (!teeSelect) return [...TEE_VALUES];
    const lookup = String(Number(teeSelect.dataset.lookup || 0) + 1);
    teeSelect.dataset.lookup = lookup;
    const tees = await fetchAllowedTees(player || teePlayerFromInputs(playerNumber));
    if (teeSelect.dataset.lookup === lookup) fillTeeOptions(teeSelect, tees, teeSelect.value);
    return tees;
}
window.refreshTeeOptions = refreshTeeOptions;

// Re-check a player's tees whenever their name, email or GHIN changes,
// including when a member is picked from the suggestions. Safe to call again.
function bindTeeRefresh(playerNumber) {
    const suffix = playerNumber === 2 ? '2' : '';
    ['name', 'email', 'ghin'].forEach(field => {
        const input = document.getElementById(`modal-${field}${suffix}`);
        if (!input || input.dataset.teeBound) return;
        input.dataset.teeBound = '1';
        const refresh = () => refreshTeeOptions(teePlayerFromInputs(playerNumber), playerNumber);
        input.addEventListener('change', refresh);
        if (field === 'name') input.addEventListener('member-selected', refresh);
    });
}

// Before moving on: re-check the player's tees. If the chosen tee isn't
// allowed (their details changed), it's switched to Blue and the player is
// told. Returns true if the chosen tee can be used.
async function confirmTeeAllowed(playerNumber) {
    const teeSelect = teeSelectFor(playerNumber);
    if (!teeSelect) return true;
    const player = teePlayerFromInputs(playerNumber);
    if (playerNumber === 2 && !player.name) return true; // no Player 2
    const chosen = teeSelect.value || 'Blue';
    const tees = await refreshTeeOptions(player, playerNumber);
    if (tees.includes(chosen)) return true;
    const rule = chosen === 'Red' ? 'players 70 and older' : 'players 60 and older';
    alert(`${chosen} Tee is only available to ${rule}, so Player ${playerNumber}'s tee has been changed to Blue Tee. Please check it and try again.`);
    return false;
}

window.TeeSelect = { reset: resetTeeOptions, bind: bindTeeRefresh, confirm: confirmTeeAllowed, set: setTeeSelect };

// Ask the server for the real prices (same logic as checkout), which include
// the board member price. Returns [] on any failure so the cart still renders.
async function fetchServerPrices(cart) {
    try {
        const response = await fetch('/api/cart/price', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cartItems: cart })
        });
        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data.items) ? data.items : [];
    } catch (error) {
        return [];
    }
}

async function renderCart() {
    if (!document.getElementById("cart-rows")) return; 

    if (!imageManagerImages) {
        imageManagerImages = await fetchImagesFromImageManager();
    }

    const cart = loadCart();
    console.log('renderCart: Current cart items:', cart);
    
    const rows = document.getElementById("cart-rows");
    const empty = document.getElementById("cart-empty");
    const summary = document.getElementById("cart-summary");
    const subtotalEl = document.getElementById("cart-subtotal");
    const serverPrices = cart.length ? await fetchServerPrices(cart) : [];

    rows.innerHTML = "";

    if (cart.length === 0) {
        empty.style.display = "block";
        summary.style.display = "none";
        return;
    }

    empty.style.display = "none";
    summary.style.display = "block";

    let subtotal = 0;

    for (const [itemIndex, item] of cart.entries()) {
        const serverPrice = serverPrices[itemIndex] || null;
        const boardPrice = serverPrice && serverPrice.boardPrice > 0 ? serverPrice : null;
        const row = document.createElement("div");
        row.className = "cart-row sqs-row";

        const imgWrap = document.createElement("div");
        imgWrap.className = "cart-row-img sqs-cart-img";
        
        let tournamentData = null;
        if (item.type === 'tournament' && item.tournamentId) {
            try {
                const response = await fetch(`/api/tournaments/${item.tournamentId}`);
                if (response.ok) {
                    tournamentData = await response.json();
                }
            } catch (error) {}
        }
        
        let imageUrl = item.image;
        if (!imageUrl) {
            imageUrl = getImageForProduct(item.productId, tournamentData);
        }
        
        if (imageUrl) {
            imgWrap.style.backgroundImage = `url('${imageUrl}')`;
            imgWrap.style.backgroundSize = 'cover';
            imgWrap.style.backgroundPosition = 'center';
        } else {
            imgWrap.style.backgroundColor = '#f0f0f0';
            imgWrap.style.display = 'flex';
            imgWrap.style.alignItems = 'center';
            imgWrap.style.justifyContent = 'center';
            imgWrap.innerHTML = '<span style="color: #999;">No Image</span>';
        }

        const desc = document.createElement("div");
        desc.className = "cart-row-desc sqs-cart-desc";
        
        const titleDiv = document.createElement("div");
        titleDiv.className = "cart-row-title";
        titleDiv.textContent = item.name;
        
        const detailsDiv = document.createElement("div");
        detailsDiv.className = "cart-row-details";
        
        if (item.type === 'tournament') {
            let details = [];
            if (item.form.name) details.push(`Player: ${item.form.name}`);
            details.push(`Tee: ${normalizeTeeValue(item.form.tee)}`);
            if (item.form.startingTime) details.push(`Starting Time: ${item.form.startingTime}`);
            if (item.form.sidePots) {
                const sidePotPrice = item.sidePotPrice || 25;
                details.push(`Side Pots (Player 1): $${sidePotPrice}`);
            }
            if (item.form.roulette) {
                const roulettePrice = item.roulettePrice || 30;
                details.push(`Roulette (Player 1): $${roulettePrice}`);
            }
            if (item.form.additionalPlayers && item.form.additionalPlayers.length > 0) {
                const playerDetails = item.form.additionalPlayers.map((p, index) => {
                    const playerNum = index + 2;
                    let details = `${p.name} (${normalizeTeeValue(p.tee)} Tee)`;
                    if (p.payForPlayer) {
                        details += ' (paid)';
                    }
                    if (playerNum === 2 && p.sidePots) {
                        const sidePotPrice = item.sidePotPrice || 25;
                        details += ` + Side Pots $${sidePotPrice}`;
                    }
                    if (playerNum === 2 && p.roulette) {
                        const roulettePrice = item.roulettePrice || 30;
                        details += ` + Roulette $${roulettePrice}`;
                    }
                    return details;
                }).join(', ');
                details.push(`Additional Player: ${playerDetails}`);
            }
            // Add notes if present
            if (item.form.notes) {
                details.push(`Notes: ${item.form.notes}`);
            }
            if (item.tournamentId) {
                details.push(`Tournament: ${item.tournamentId}`);
            }
            detailsDiv.textContent = details.join(' | ');
        } else {
            let details = [];
            if (item.form.name) details.push(`Name: ${item.form.name}`);
            if (item.form.email) details.push(`Email: ${item.form.email}`);
            if (item.form.birthdate && window.BirthdateFields) {
                details.push(`Birthdate: ${window.BirthdateFields.format(item.form.birthdate)}`);
            }
            if (item.productId !== 'new-membership' && item.form.ghin) {
                details.push(`GHIN: ${item.form.ghin}`);
            }
            detailsDiv.textContent = details.join(' | ');
        }
        
        const editDetailsBtn = document.createElement("button");
        editDetailsBtn.className = "cart-edit-details-btn";
        editDetailsBtn.textContent = "Edit Details";
        
        desc.appendChild(titleDiv);
        desc.appendChild(detailsDiv);
        desc.appendChild(editDetailsBtn);

        const price = document.createElement("div");
        price.className = "cart-row-price sqs-cart-price";
        const displayPrice = serverPrice ? serverPrice.price : item.price;
        if (boardPrice && displayPrice !== item.price) {
            const regular = document.createElement("s");
            regular.className = "cart-row-regular-price";
            regular.textContent = `$${item.price.toFixed(2)}`;
            price.appendChild(regular);
            price.appendChild(document.createTextNode(`$${displayPrice.toFixed(2)}`));
            const who = boardPrice.boardPlayers.map(n => `Player ${n}`).join(' & ');
            const note = document.createElement("span");
            note.className = "cart-row-board-note";
            note.textContent = `Board Member Price $${boardPrice.boardPrice.toFixed(2)} (${who})`;
            price.appendChild(note);
        } else {
            price.textContent = `$${displayPrice.toFixed(2)}`;
        }
        subtotal += displayPrice;

        const actions = document.createElement("div");
        actions.className = "cart-actions sqs-cart-actions";

        const removeBtn = document.createElement("button");
        removeBtn.className = "cart-action-btn remove-btn";
        removeBtn.textContent = "Remove";
        removeBtn.dataset.itemId = item.id;

        actions.appendChild(removeBtn);

        row.appendChild(imgWrap);
        row.appendChild(desc);
        row.appendChild(price);
        row.appendChild(actions);
        rows.appendChild(row);

        removeBtn.addEventListener("click", (e) => {
            const itemId = e.currentTarget.dataset.itemId;
            removeCartItem(itemId);
        });

        editDetailsBtn.addEventListener("click", () => {
            openEditModal(item, tournamentData);
        });
    }

    subtotalEl.textContent = "$" + subtotal.toFixed(2);
}

/* ============================================================
   Modal Editing
   ============================================================ */

let editingItemId = null;

function openEditModal(item, tournamentData = null) {
    editingItemId = item.id;
    if (item.type === 'tournament') {
        openTournamentEditModal(item, tournamentData);
    } else {
        openMembershipEditModal(item);
    }
}

function openTournamentEditModal(item, tournamentData = null) {
    console.log('openTournamentEditModal called with item:', item);
    console.log('tournamentData:', tournamentData);
    
    let dataToPass = tournamentData;
    if (!dataToPass) {
        console.log('No tournament data passed, building from item properties');
        dataToPass = {
            sidePotOption: item.sidePotOptionEnabled !== false,
            rouletteOption: item.rouletteOptionEnabled !== false,
            sidePot: item.sidePotPrice || 25,
            roulette: item.roulettePrice || 30,
            price: item.basePrice || 0,
            title: item.name || 'Tournament'
        };
        console.log('Built dataToPass from item:', dataToPass);
    } else {
        console.log('Using passed tournamentData:', dataToPass);
    }

    window.tournamentDataForEditModal = dataToPass;
    console.log('Set window.tournamentDataForEditModal:', window.tournamentDataForEditModal);

    fetch("/cart/edit-tournament-modal.html")
        .then(res => {
            if (!res.ok) throw new Error('Tournament edit modal not found');
            return res.text();
        })
        .then(html => {
            console.log('Edit modal HTML loaded successfully');
            const modifiedHtml = html;

            const existingModal = document.getElementById("edit-modal");
            if (existingModal) existingModal.remove();

            const modalContainer = document.createElement("div");
            modalContainer.id = "edit-modal";
            
            // Extract script content from HTML
            const scriptMatch = modifiedHtml.match(/<script>([\s\S]*?)<\/script>/);
            const scriptContent = scriptMatch ? scriptMatch[1] : '';
            
            // Remove script tags from HTML (we'll execute manually)
            const htmlWithoutScript = modifiedHtml.replace(/<script>[\s\S]*?<\/script>/, '');
            
            modalContainer.innerHTML = htmlWithoutScript;
            document.body.appendChild(modalContainer);
            console.log('Edit modal added to DOM');

            // Execute the script manually
            if (scriptContent) {
                console.log('Executing modal script...');
                try {
                    const scriptElement = document.createElement('script');
                    scriptElement.textContent = scriptContent;
                    document.body.appendChild(scriptElement);
                    console.log('Modal script executed');
                } catch (error) {
                    console.error('Error executing modal script:', error);
                }
            }

            // Now the functions should be available, call them
            setTimeout(() => {
                if (typeof window.setTournamentDataForEditModal === 'function') {
                    console.log('Calling window.setTournamentDataForEditModal with dataToPass');
                    window.setTournamentDataForEditModal(dataToPass);
                } else {
                    console.error('window.setTournamentDataForEditModal still not available');
                }
            }, 50);

            // Fill form values - use a simpler, more direct approach
            console.log('Filling form values from item:', item);
            
            // Basic fields
            document.getElementById("modal-name").value = item.form.name || "";
            document.getElementById("modal-email").value = item.form.email || "";
            document.getElementById("modal-phone").value = formatPhoneNumber(item.form.phone || "");
            document.getElementById("modal-ghin").value = item.form.ghin || "";
            document.getElementById("side-pots").checked = item.form.sidePots || false;
            document.getElementById("roulette").checked = item.form.roulette || false;
            
            // Set starting time - using a simpler approach
            const startingTimeSelect = document.getElementById("starting-time");
            if (startingTimeSelect && item.form.startingTime) {
                console.log('Setting starting time to:', item.form.startingTime);
                startingTimeSelect.value = item.form.startingTime;
                console.log('Starting time value after setting:', startingTimeSelect.value);
                if (startingTimeSelect.value !== item.form.startingTime) {
                    for (let i = 0; i < startingTimeSelect.options.length; i++) {
                        if (startingTimeSelect.options[i].text === item.form.startingTime || 
                            startingTimeSelect.options[i].value === item.form.startingTime) {
                            startingTimeSelect.selectedIndex = i;
                            console.log('Found by text match, selected index:', i);
                            break;
                        }
                    }
                }
            } else if (startingTimeSelect) {
                console.log('No starting time value to set, resetting to placeholder');
                startingTimeSelect.selectedIndex = 0;
            }

            // Fill additional player (Player 2 only)
            for (let i = 0; i < 1; i++) {
                const playerIndex = i + 2;
                const player = item.form.additionalPlayers ? item.form.additionalPlayers[i] : null;
                if (player) {
                    document.getElementById(`modal-name${playerIndex}`).value = player.name || "";
                    document.getElementById(`modal-email${playerIndex}`).value = player.email || "";
                    document.getElementById(`modal-phone${playerIndex}`).value = formatPhoneNumber(player.phone || "");
                    document.getElementById(`modal-ghin${playerIndex}`).value = player.ghin || "";

                    const payCheckbox = document.getElementById(`pay-player${playerIndex}`);
                    if (payCheckbox) payCheckbox.checked = player.payForPlayer || false;

                    if (playerIndex === 2) {
                        const sidePotsCheckbox = document.getElementById(`player2-sidepots`);
                        if (sidePotsCheckbox) {
                            console.log('Setting Player 2 side pots checked to:', player.sidePots || false);
                            sidePotsCheckbox.checked = player.sidePots || false;
                        }
                        const rouletteCheckbox = document.getElementById('player2-roulette');
                        if (rouletteCheckbox) rouletteCheckbox.checked = player.roulette === true;
                    }
                }
            }

            // Tees: each player's saved tee (Blue for items added before tees
            // existed), then only the tees their age allows. Re-checked when a
            // player's name, email or GHIN changes.
            const savedTee2 = item.form.additionalPlayers && item.form.additionalPlayers[0]
                ? item.form.additionalPlayers[0].tee : 'Blue';
            setTeeSelect(item.form.tee, 1);
            setTeeSelect(savedTee2, 2);
            [1, 2].forEach(n => {
                bindTeeRefresh(n);
                refreshTeeOptions(teePlayerFromInputs(n), n);
            });

            // Fill notes
            const notesInput = document.getElementById('modal-notes');
            if (notesInput) {
                notesInput.value = item.form.notes || '';
            }

            const roulettePriceEl = document.getElementById('roulette-price');
            const sidePotPriceEl = document.getElementById('side-pot-price');
            const player2SidePotPriceEl = document.getElementById('player2-sidepot-price');

            if (roulettePriceEl) roulettePriceEl.textContent = '$' + (item.roulettePrice || 30);
            if (sidePotPriceEl) sidePotPriceEl.textContent = '$' + (item.sidePotPrice || 25);
            if (player2SidePotPriceEl) player2SidePotPriceEl.textContent = '$' + (item.sidePotPrice || 25);
            const player2RoulettePriceEl = document.getElementById('player2-roulette-price');
            if (player2RoulettePriceEl) player2RoulettePriceEl.textContent = '$' + (item.roulettePrice || 30);

            // Double-check starting time after a delay (in case the dropdown was re-rendered)
            setTimeout(() => {
                const teeSelect1 = teeSelectFor(1);
                if (teeSelect1 && teeSelect1.value !== normalizeTeeValue(item.form.tee)) setTeeSelect(item.form.tee, 1);
                const startingTimeSelect = document.getElementById("starting-time");
                if (startingTimeSelect && item.form.startingTime) {
                    console.log('Double-check starting time, current value:', startingTimeSelect.value);
                    if (startingTimeSelect.value !== item.form.startingTime) {
                        console.log('Re-setting starting time to:', item.form.startingTime);
                        startingTimeSelect.value = item.form.startingTime;
                        if (startingTimeSelect.value !== item.form.startingTime) {
                            for (let i = 0; i < startingTimeSelect.options.length; i++) {
                                if (startingTimeSelect.options[i].text === item.form.startingTime || 
                                    startingTimeSelect.options[i].value === item.form.startingTime) {
                                    startingTimeSelect.selectedIndex = i;
                                    console.log('Found by text match on double-check, selected index:', i);
                                    break;
                                }
                            }
                        }
                    }
                }
            }, 100);

            setTimeout(() => {
                console.log('Calling window.updatePlayer2SidePotVisibility after delay');
                if (typeof window.updatePlayer2SidePotVisibility === 'function') {
                    window.updatePlayer2SidePotVisibility();
                } else {
                    console.warn('window.updatePlayer2SidePotVisibility not available, forcing manual visibility');
                    const container = document.getElementById('player2-sidepot-container');
                    if (container) {
                        const sidePotEnabled = dataToPass && dataToPass.sidePotOption !== false;
                        console.log('Manually setting container display to:', sidePotEnabled ? 'flex' : 'none');
                        container.style.display = sidePotEnabled ? 'flex' : 'none';
                    }
                }
                setupEditModalPhoneFormatting();
                setupEditModalGHINFormatting();
                setupEditModalTooltips();
            }, 200);

            if (typeof initMemberAutocomplete === 'function') {
                setTimeout(() => initMemberAutocomplete(), 150);
            }

            modalContainer.style.display = "flex";
            bindEditModalEvents();
        })
        .catch(error => {
            console.error('Error loading edit modal:', error);
            openSimpleEditModal(item);
        });
}

function openMembershipEditModal(item) {
    fetch("/cart/edit-membership-modal.html")
        .then(res => {
            if (!res.ok) throw new Error('Membership edit modal not found');
            return res.text();
        })
        .then(html => {
            const existingModal = document.getElementById("edit-modal");
            if (existingModal) existingModal.remove();
            
            const modalContainer = document.createElement("div");
            modalContainer.id = "edit-modal";
            modalContainer.innerHTML = html;
            document.body.appendChild(modalContainer);
            
            const membershipType = item.productId || 'membership-renewal';
            configureGHINField(membershipType, item);
            
            document.getElementById("modal-name").value = item.form.name || "";
            document.getElementById("modal-email").value = item.form.email || "";
            const phoneValue = item.form.phone || "";
            document.getElementById("modal-phone").value = formatPhoneNumber(phoneValue);
            
            const ghinInput = document.getElementById("modal-ghin");
            if (ghinInput && item.form.ghin) {
                ghinInput.value = item.form.ghin;
            }
            
            // Birthdate (new memberships only)
            const birthdateRow = document.getElementById("birthdate-row");
            const birthMonth = document.getElementById("modal-birth-month");
            const birthDay = document.getElementById("modal-birth-day");
            const birthYear = document.getElementById("modal-birth-year");
            if (membershipType === 'new-membership' && birthdateRow && birthMonth && window.BirthdateFields) {
                birthdateRow.style.display = '';
                window.BirthdateFields.setup(birthMonth, birthDay, birthYear, () => {
                    const errorEl = document.getElementById("birthdate-error");
                    if (errorEl) errorEl.style.display = 'none';
                });
                window.BirthdateFields.set(birthMonth, birthDay, birthYear, item.form.birthdate);
            }
            
            setTimeout(() => {
                setupEditModalPhoneFormatting();
                setupEditModalGHINFormatting();
            }, 50);
            
            if (membershipType === 'membership-renewal' && typeof initMemberAutocomplete === 'function') {
                setTimeout(() => initMemberAutocomplete(), 100);
            }
            
            modalContainer.style.display = "flex";
            bindEditModalEvents();
        })
        .catch(error => {
            console.error('Error loading edit modal:', error);
            openSimpleEditModal(item);
        });
}

function configureGHINField(membershipType, item) {
    const ghinRow = document.getElementById('ghin-row');
    const ghinInput = document.getElementById('modal-ghin');
    const ghinHint = document.getElementById('ghin-hint');
    const membershipBadge = document.getElementById('membership-type-badge');
    
    if (!ghinRow || !ghinInput) return;
    
    if (membershipType === 'new-membership') {
        ghinRow.style.display = 'none';
        ghinInput.required = false;
        if (membershipBadge) {
            membershipBadge.textContent = 'New Membership';
            membershipBadge.style.backgroundColor = '#e3f2fd';
            membershipBadge.style.color = '#1976d2';
        }
        if (ghinHint) {
            ghinHint.style.display = 'block';
            ghinHint.textContent = 'GHIN is not required for new memberships';
        }
    } else {
        ghinRow.style.display = 'flex';
        ghinInput.required = true;
        if (membershipBadge) {
            membershipBadge.textContent = 'Renewal';
            membershipBadge.style.backgroundColor = '#fff3e0';
            membershipBadge.style.color = '#ed6c02';
        }
        if (ghinHint) {
            ghinHint.style.display = 'none';
        }
    }
}

function openSimpleEditModal(item) {
    const existingModal = document.getElementById("edit-modal");
    if (existingModal) existingModal.remove();
    
    const modalContainer = document.createElement("div");
    modalContainer.id = "edit-modal";
    modalContainer.style.cssText = `
        position: fixed; inset: 0; background: rgba(0,0,0,0.45); 
        display: flex; align-items: center; justify-content: center; 
        z-index: 2000; display: none;
    `;
    
    modalContainer.innerHTML = `
        <div style="width:720px; max-width:95%; background:#fff; border-radius:8px; padding:20px; box-shadow:0 10px 30px rgba(0,0,0,.2);">
            <div style="display:flex; justify-content:space-between; align-items:center;">
                <h3 style="margin:0;">Edit Item Details</h3>
                <button id="modal-close" style="background:transparent; border:none; font-size:18px; cursor:pointer;">✕</button>
            </div>
            <div style="margin-top:12px;">
                <label for="modal-name">Name</label>
                <input id="modal-name" type="text" style="width:100%; padding:8px; margin-bottom:8px;" />
                <label for="modal-email">Email</label>
                <input id="modal-email" type="email" style="width:100%; padding:8px; margin-bottom:8px;" />
                <label for="modal-phone">Phone</label>
                <input id="modal-phone" type="text" style="width:100%; padding:8px; margin-bottom:8px;" />
                <label for="modal-ghin">GHIN Number</label>
                <input id="modal-ghin" type="text" style="width:100%; padding:8px; margin-bottom:8px;" />
                <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:8px;">
                    <button id="modal-close-2" class="btn" style="border-radius:24px; padding:8px 14px; background:transparent; border:1px solid #ddd;">Cancel</button>
                    <button id="modal-save" class="btn" style="border-radius:24px; padding:8px 14px; background:#000; color:#fff;">Save</button>
                </div>
            </div>
        </div>
    `;
    
    document.body.appendChild(modalContainer);
    document.getElementById("modal-name").value = item.form.name || "";
    document.getElementById("modal-email").value = item.form.email || "";
    const phoneValue = item.form.phone || "";
    document.getElementById("modal-phone").value = formatPhoneNumber(phoneValue);
    document.getElementById("modal-ghin").value = item.form.ghin || "";
    
    setTimeout(() => {
        setupEditModalPhoneFormatting();
        setupEditModalGHINFormatting();
    }, 50);
    
    modalContainer.style.display = "flex";
    bindEditModalEvents();
}

/* ============================================================
   FIXED: bindEditModalEvents - uses event delegation, disables buttons during save
   ============================================================ */
function bindEditModalEvents() {
    const modal = document.getElementById("edit-modal");
    if (!modal) return;

    // Prevent attaching multiple delegation listeners
    if (modal.dataset.bound === 'true') return;
    modal.dataset.bound = 'true';

    // Close modal when clicking outside the dialog. The loaded modal HTML has
    // its own .edit-modal-backdrop inside the wrapper, so both count as outside.
    // Only close if the press also started outside, so dragging a text
    // selection out of a field doesn't close the menu.
    const isOutside = (el) => el === modal || (el && el.classList && el.classList.contains('edit-modal-backdrop'));
    let pressStartedOutside = false;
    modal.addEventListener('mousedown', function(e) {
        pressStartedOutside = isOutside(e.target);
    });
    modal.addEventListener('click', function(e) {
        if (pressStartedOutside && isOutside(e.target)) {
            closeEditModal();
        }
        pressStartedOutside = false;
    });

    // Delegate button clicks
    modal.addEventListener('click', function(e) {
        const button = e.target.closest('button');
        if (!button) return;

        const id = button.id;

        // Cancel buttons
        if (id === 'modal-close-2' || id === 'modal-close') {
            e.preventDefault();
            closeEditModal();
            return;
        }

        // Save buttons
        if (id === 'modal-save' || id === 'modal-save-top') {
            e.preventDefault();
            e.stopPropagation();

            // Prevent double-clicks / concurrent saves
            if (isSaving) {
                console.log('Save already in progress, ignoring click');
                return;
            }

            console.log('Save button clicked:', id);
            saveEditModal();
        }
    });
}

function closeEditModal() {
    const modal = document.getElementById("edit-modal");
    if (modal) {
        modal.style.display = "none";
        setTimeout(() => modal.remove(), 300);
    }
    editingItemId = null;
}

/* ============================================================
   FIXED: saveEditModal - adds saving flag and disables buttons
   ============================================================ */
function saveEditModal() {
    if (!editingItemId) {
        console.error('No item ID set for editing');
        return;
    }

    // Prevent concurrent saves
    if (isSaving) {
        console.log('Save already in progress');
        return;
    }

    console.log('saveEditModal called for item ID:', editingItemId);

    // Disable save buttons to prevent double clicks
    const saveButtons = document.querySelectorAll('#modal-save, #modal-save-top');
    saveButtons.forEach(btn => btn.disabled = true);

    isSaving = true;

    try {
        const cart = loadCart();
        const item = cart.find(i => i.id === editingItemId);
        if (!item) {
            console.error('Item not found in cart:', editingItemId);
            isSaving = false;
            saveButtons.forEach(btn => btn.disabled = false);
            return;
        }

        console.log('Saving edit for item:', item);

        if (item.type === 'tournament') {
            // Each player's tee must suit their age
            (async () => (await confirmTeeAllowed(1)) && (await confirmTeeAllowed(2)))().then(ok => {
                if (!ok) {
                    isSaving = false;
                    saveButtons.forEach(btn => btn.disabled = false);
                    return;
                }
                saveTournamentEditModal();
            }).catch(error => {
                console.error('Error saving edit:', error);
                isSaving = false;
                saveButtons.forEach(btn => btn.disabled = false);
            });
        } else {
            saveMembershipEditModal();
        }
    } catch (error) {
        console.error('Error saving edit:', error);
        isSaving = false;
        saveButtons.forEach(btn => btn.disabled = false);
    }
}

function saveTournamentEditModal() {
    const cart = loadCart();
    const item = cart.find(i => i.id === editingItemId);
    if (!item) {
        console.error('Item not found in cart during save:', editingItemId);
        // Reset saving state and re-enable buttons
        isSaving = false;
        document.querySelectorAll('#modal-save, #modal-save-top').forEach(btn => btn.disabled = false);
        return;
    }
    
    console.log('saveTournamentEditModal - item before update:', item);
    
    const updatedForm = {
        name: document.getElementById("modal-name").value,
        email: document.getElementById("modal-email").value,
        phone: document.getElementById("modal-phone").value,
        ghin: document.getElementById("modal-ghin").value,
        sidePots: document.getElementById("side-pots").checked,
        roulette: document.getElementById("roulette").checked,
        startingTime: document.getElementById("starting-time").value,
        tee: normalizeTeeValue(document.getElementById("tee-select")?.value)
    };
    
    const additionalPlayers = [];
    let additionalPlayersTotalFee = 0;
    const basePrice = parseFloat(item.basePrice || (item.form.tournamentPrice || 0));
    let player2SidePotsAdded = false;
    
    const roulettePrice = parseFloat(item.roulettePrice || 30);
    const sidePotPrice = parseFloat(item.sidePotPrice || 25);
    
    let addons = [];
    let addonsTotal = 0;
    
    if (updatedForm.sidePots) {
        addons.push({ name: 'Side Pots (Player 1)', price: sidePotPrice });
        addonsTotal += sidePotPrice;
    }
    
    if (updatedForm.roulette) {
        addons.push({ name: 'Roulette (Player 1)', price: roulettePrice });
        addonsTotal += roulettePrice;
    }
    
    for (let i = 2; i <= 2; i++) {
        const nameInput = document.getElementById(`modal-name${i}`);
        if (nameInput && nameInput.value) {
            const payCheckbox = document.getElementById(`pay-player${i}`);
            
            let playerSidePots = false;
            if (i === 2) {
                const sidePotsCheckbox = document.getElementById(`player2-sidepots`);
                if (sidePotsCheckbox) {
                    playerSidePots = sidePotsCheckbox.checked;
                    if (playerSidePots) {
                        player2SidePotsAdded = true;
                        addons.push({ name: 'Side Pots (Player 2)', price: sidePotPrice });
                        addonsTotal += sidePotPrice;
                    }
                }
            }

            // Player 2 Roulette (only when the tournament offers roulette)
            let playerRoulette = false;
            if (i === 2 && item.rouletteOptionEnabled !== false) {
                const rouletteCheckbox = document.getElementById('player2-roulette');
                playerRoulette = !!(rouletteCheckbox && rouletteCheckbox.checked);
                if (playerRoulette) {
                    addons.push({ name: 'Roulette (Player 2)', price: roulettePrice });
                    addonsTotal += roulettePrice;
                }
            }
            
            const playerData = {
                name: nameInput.value,
                email: document.getElementById(`modal-email${i}`).value,
                phone: document.getElementById(`modal-phone${i}`).value,
                ghin: document.getElementById(`modal-ghin${i}`).value,
                payForPlayer: payCheckbox ? payCheckbox.checked : false,
                sidePots: playerSidePots,
                roulette: playerRoulette,
                tee: normalizeTeeValue(teeSelectFor(i)?.value)
            };
            additionalPlayers.push(playerData);
            if (playerData.payForPlayer) {
                additionalPlayersTotalFee += basePrice;
            }
        }
    }
    updatedForm.additionalPlayers = additionalPlayers;
    updatedForm.player2SidePots = player2SidePotsAdded;
    updatedForm.addons = addons;
    updatedForm.addonsTotal = addonsTotal;

    // Capture notes
    const notesInput = document.getElementById('modal-notes');
    if (notesInput) {
        updatedForm.notes = notesInput.value.trim();
    } else {
        updatedForm.notes = '';
    }
    
    const totalPrice = basePrice + addonsTotal + additionalPlayersTotalFee;
    
    console.log('saveTournamentEditModal - calculated totalPrice:', totalPrice);
    console.log('saveTournamentEditModal - updatedForm:', updatedForm);
    
    updateCartItem(editingItemId, { 
        form: updatedForm,
        price: totalPrice
    });
    
    // Close modal and reset saving state after a short delay
    setTimeout(() => {
        closeEditModal();
        isSaving = false;
        document.querySelectorAll('#modal-save, #modal-save-top').forEach(btn => btn.disabled = false);
    }, 150);
}

function saveMembershipEditModal() {
    const ghinInput = document.getElementById("modal-ghin");
    const membershipBadge = document.getElementById('membership-type-badge');
    const membershipType = membershipBadge ? 
        (membershipBadge.textContent === 'New Membership' ? 'new-membership' : 'membership-renewal') : 
        'membership-renewal';
    
    // Start from the existing form so fields this menu doesn't show
    // (hasGhin, etc.) are kept
    const existingItem = loadCart().find(i => i.id === editingItemId);
    const updatedForm = {
        ...(existingItem && existingItem.form ? existingItem.form : {}),
        name: document.getElementById("modal-name").value,
        email: document.getElementById("modal-email").value,
        phone: document.getElementById("modal-phone").value,
    };
    // The name may have been edited, so first/last come from the full name
    delete updatedForm.firstName;
    delete updatedForm.lastName;
    
    if (membershipType === 'new-membership') {
        const birthMonth = document.getElementById("modal-birth-month");
        const birthDay = document.getElementById("modal-birth-day");
        const birthYear = document.getElementById("modal-birth-year");
        if (birthMonth && window.BirthdateFields) {
            const birthdate = window.BirthdateFields.read(birthMonth, birthDay, birthYear);
            if (birthdate.error) {
                const errorEl = document.getElementById("birthdate-error");
                if (errorEl) {
                    errorEl.textContent = birthdate.error;
                    errorEl.style.display = 'block';
                }
                birthMonth.focus();
                isSaving = false;
                document.querySelectorAll('#modal-save, #modal-save-top').forEach(btn => btn.disabled = false);
                return;
            }
            updatedForm.birthdate = birthdate.value;
        }
    }
    
    if (membershipType === 'membership-renewal' && ghinInput) {
        if (!ghinInput.value.trim()) {
            alert('GHIN number is required for membership renewal');
            // Reset saving state and re-enable buttons
            isSaving = false;
            document.querySelectorAll('#modal-save, #modal-save-top').forEach(btn => btn.disabled = false);
            return;
        }
        updatedForm.ghin = ghinInput.value;
    }

    updateCartItem(editingItemId, { form: updatedForm });
    
    setTimeout(() => {
        closeEditModal();
        isSaving = false;
        document.querySelectorAll('#modal-save, #modal-save-top').forEach(btn => btn.disabled = false);
    }, 150);
}

// Initialize cart when DOM is loaded
document.addEventListener("DOMContentLoaded", async () => {
    console.log('cart.js: DOMContentLoaded - Starting initialization');
    clearCartOnSuccessPage();
    if (!imageManagerImages) {
        imageManagerImages = await fetchImagesFromImageManager();
    }
    renderCart();
    setTimeout(clearCartOnSuccessPage, 100);
    setTimeout(clearCartOnSuccessPage, 500);
});

document.addEventListener("cartUpdated", () => {
    console.log('cart.js: cartUpdated event received, re-rendering');
    renderCart();
});

/* ============================================================
   Enhanced Stripe Checkout Handler
   ============================================================ */
document.addEventListener("DOMContentLoaded", () => {
    const checkoutButton = document.getElementById("checkout-button");
    if (!checkoutButton) return;

    checkoutButton.addEventListener("click", async () => {
        const cart = loadCart();
        if (cart.length === 0) return;

        let customerEmail = '';
        let customerName = '';
        
        for (const item of cart) {
            if (item.form && item.form.email) {
                customerEmail = item.form.email;
                if (item.form.name) {
                    customerName = item.form.name;
                }
                break;
            }
        }
        
        if (!customerEmail) {
            customerEmail = prompt("Please enter your email address for the receipt:");
            if (!customerEmail) {
                alert("Email is required for checkout.");
                return;
            }
        }

        checkoutButton.disabled = true;
        checkoutButton.textContent = "Processing...";

        try {
            const response = await fetch("/api/create-checkout-session", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    cartItems: cart,
                    customerEmail: customerEmail,
                    customerName: customerName
                })
            });

            const data = await response.json();
            
            if (!response.ok) {
                throw new Error(data.error || 'Failed to create checkout session');
            }

            window.location.href = data.url;
            
        } catch (error) {
            alert("Error during checkout: " + error.message);
            checkoutButton.disabled = false;
            checkoutButton.textContent = "Checkout";
        }
    });
});

function checkForSuccessfulReturn() {
    return clearCartOnSuccessPage();
}

document.addEventListener("DOMContentLoaded", () => {
    checkForSuccessfulReturn();
});

console.log('cart.js: Script loading, checking for success page...');
clearCartOnSuccessPage();