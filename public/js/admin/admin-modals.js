// admin-modals.js - Modal functionality for admin

// ============================================
// UNSAVED CHANGES MODAL
// ============================================
// Changes are noticed two ways: the page flags them (markUnsaved), or the
// editor's data no longer matches what was last loaded or saved. Every time
// a page records its saved copy (originalData), the data is snapshotted on
// the next tick, after the page has finished sorting/tidying what it loaded.
(function trackSavedSnapshot() {
    let original = AdminCommon.originalData;
    AdminCommon._savedSnapshot = null;
    Object.defineProperty(AdminCommon, 'originalData', {
        configurable: true,
        enumerable: true,
        get() { return original; },
        set(value) {
            original = value;
            setTimeout(() => AdminCommon.takeSavedSnapshot(), 0);
        }
    });
})();

AdminCommon.takeSavedSnapshot = function() {
    try {
        this._savedSnapshot = JSON.stringify(this.data);
    } catch (e) {
        this._savedSnapshot = null;
    }
};

AdminCommon.hasChanges = function() {
    if (this.hasUnsavedChanges) return true;
    if (this._savedSnapshot === null) return false;
    try {
        return JSON.stringify(this.data) !== this._savedSnapshot;
    } catch (e) {
        return false;
    }
};

// How "Save & Exit" saves. Pages with their own save (e.g. Monthly
// Tournament) replace this. Resolves true when saved, false to stay on the
// page (the page has already said what's wrong).
AdminCommon.saveForExit = function() {
    return this.save()
        .then(() => true)
        .catch(err => {
            alert('Error saving: ' + err.message);
            return false;
        });
};

AdminCommon.goToAdminMenu = function() {
    this._leaving = true; // no browser "leave site?" prompt
    window.location.href = '/admin';
};

AdminCommon.checkUnsavedChanges = function() {
    if (this.hasChanges()) {
        const modal = document.getElementById('unsavedModal');
        modal.style.display = 'flex';
        const saveButton = modal.querySelector('.unsaved-save');
        if (saveButton) saveButton.focus();
    } else {
        this.goToAdminMenu();
    }
};

AdminCommon.saveAndExit = function() {
    if (this._exitSaving) return;
    this._exitSaving = true;
    const modal = document.getElementById('unsavedModal');
    const buttons = modal ? modal.querySelectorAll('button') : [];
    const saveButton = modal ? modal.querySelector('.unsaved-save') : null;
    const label = saveButton ? saveButton.textContent : '';
    buttons.forEach(b => b.disabled = true);
    if (saveButton) saveButton.textContent = 'Saving...';

    Promise.resolve()
        .then(() => this.saveForExit())
        .catch(err => {
            alert('Error saving: ' + err.message);
            return false;
        })
        .then(saved => {
            this._exitSaving = false;
            buttons.forEach(b => b.disabled = false);
            if (saveButton) saveButton.textContent = label;
            if (saved) {
                this.hasUnsavedChanges = false;
                this.goToAdminMenu();
            } else if (modal) {
                modal.style.display = 'none'; // stay so nothing is lost
            }
        });
};

AdminCommon.exitWithoutSaving = function() {
    this.hasUnsavedChanges = false;
    document.getElementById('unsavedModal').style.display = 'none';
    this.goToAdminMenu();
};

// Clicking outside the popup or pressing Esc closes it and stays on the page
AdminCommon.cancelExit = function() {
    if (this._exitSaving) return;
    document.getElementById('unsavedModal').style.display = 'none';
};

// ============================================
// MODAL TEMPLATE
// ============================================
window.ModalTemplate = {
    createUnsavedModal: function() {
        return `
            <div class="modal-overlay" id="unsavedModal" style="display: none;">
                <div class="modal">
                    <h3>⚠️ Unsaved Changes</h3>
                    <p>You have changes that haven't been saved. Do you want to save them before going back to the admin menu?</p>
                    <div class="modal-buttons">
                        <button class="unsaved-discard" onclick="AdminCommon.exitWithoutSaving()" style="background: #dc3545; color: white;">🗑️ Discard &amp; Exit</button>
                        <button class="unsaved-save" onclick="AdminCommon.saveAndExit()" style="background: #28a745; color: white;">💾 Save &amp; Exit</button>
                    </div>
                </div>
            </div>
        `;
    }
};

// ============================================
// AUTO-INIT FOR COMMON ELEMENTS
// ============================================
// Add the popup to the page. These scripts are usually loaded after the page
// has finished loading, so don't wait for an event that has already happened.
AdminCommon.ensureUnsavedModal = function() {
    if (!document.getElementById('unsavedModal')) {
        const modalContainer = AdminCommon.createElement('div', '', ModalTemplate.createUnsavedModal());
        document.body.insertBefore(modalContainer, document.body.firstChild);
    }
    AdminCommon.bindUnsavedModalClose();
};
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => AdminCommon.ensureUnsavedModal());
} else {
    setTimeout(() => AdminCommon.ensureUnsavedModal(), 0);
}
// Close the unsaved-changes popup (and stay) on an outside click or Esc.
// The press must start outside the popup, so selecting text can't close it.
AdminCommon.bindUnsavedModalClose = function() {
    const modal = document.getElementById('unsavedModal');
    if (!modal || modal.dataset.closeBound) return;
    modal.dataset.closeBound = '1';
    let pressStartedOutside = false;
    modal.addEventListener('mousedown', e => { pressStartedOutside = e.target === modal; });
    modal.addEventListener('click', e => {
        if (e.target === modal && pressStartedOutside) AdminCommon.cancelExit();
        pressStartedOutside = false;
    });
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && modal.style.display !== 'none') AdminCommon.cancelExit();
    });
};
