// public/js/birthdate-fields.js
// Month / Day / Year birthdate inputs shared by the new member form and the
// cart's Edit Details. Values are "YYYY-MM-DD" text. Same rules as the server
// (server/utils/birthdate.js): a real date, year 1900+, at least 10 years old.
(function () {
    const MIN_YEAR = 1900;
    const MIN_AGE_YEARS = 10;

    function pad(n) {
        return String(n).padStart(2, '0');
    }

    function daysInMonth(month, year) {
        // Unknown year: allow Feb 29 so it can still be picked
        return new Date(Date.UTC(year || 2000, month, 0)).getUTCDate();
    }

    // Rebuild the Day list for the chosen month/year, keeping the day if it still fits
    function fillDays(daySelect, monthSelect, yearInput) {
        const month = parseInt(monthSelect.value, 10);
        const yearText = yearInput.value.trim();
        const year = /^\d{4}$/.test(yearText) ? parseInt(yearText, 10) : null;
        const max = month ? daysInMonth(month, year) : 31;
        const current = daySelect.value;

        daySelect.innerHTML = '<option value="">Day</option>';
        for (let d = 1; d <= max; d++) {
            const option = document.createElement('option');
            option.value = String(d);
            option.textContent = String(d);
            daySelect.appendChild(option);
        }
        if (current && parseInt(current, 10) <= max) daySelect.value = current;
    }

    // Read the three inputs. Returns { value, error, empty }.
    function read(monthSelect, daySelect, yearInput) {
        const month = parseInt(monthSelect.value, 10);
        const day = parseInt(daySelect.value, 10);
        const yearText = yearInput.value.trim();
        const empty = !month && !day && !yearText;

        if (!month || !day || !yearText) {
            return { value: null, error: 'Birthdate is required (month, day and year)', empty };
        }
        if (!/^\d{4}$/.test(yearText)) {
            return { value: null, error: 'Enter a 4-digit birth year', empty };
        }
        const year = parseInt(yearText, 10);
        if (day > daysInMonth(month, year)) {
            return { value: null, error: 'That date does not exist', empty };
        }
        if (year < MIN_YEAR) {
            return { value: null, error: `Birth year must be ${MIN_YEAR} or later`, empty };
        }
        const now = new Date();
        const latest = Date.UTC(now.getFullYear() - MIN_AGE_YEARS, now.getMonth(), now.getDate());
        if (Date.UTC(year, month - 1, day) > latest) {
            return { value: null, error: `Members must be at least ${MIN_AGE_YEARS} years old`, empty };
        }
        return { value: `${year}-${pad(month)}-${pad(day)}`, error: null, empty };
    }

    // Put a "YYYY-MM-DD" value into the three inputs (clears them if empty)
    function set(monthSelect, daySelect, yearInput, value) {
        const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
        monthSelect.value = match ? String(parseInt(match[2], 10)) : '';
        yearInput.value = match ? match[1] : '';
        fillDays(daySelect, monthSelect, yearInput);
        daySelect.value = match ? String(parseInt(match[3], 10)) : '';
    }

    // Wire up the inputs; onChange runs after any edit
    function setup(monthSelect, daySelect, yearInput, onChange) {
        fillDays(daySelect, monthSelect, yearInput);
        const changed = () => {
            fillDays(daySelect, monthSelect, yearInput);
            if (onChange) onChange();
        };
        monthSelect.addEventListener('change', changed);
        daySelect.addEventListener('change', () => { if (onChange) onChange(); });
        yearInput.addEventListener('input', function () {
            this.value = this.value.replace(/\D/g, '').slice(0, 4);
            changed();
        });
    }

    // "YYYY-MM-DD" -> "MM/DD/YYYY" ('' if none)
    function format(value) {
        const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
        return match ? `${match[2]}/${match[3]}/${match[1]}` : '';
    }

    window.BirthdateFields = { fillDays, read, set, setup, format };
})();
