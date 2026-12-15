"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.answerless = exports.inWindow = void 0;
exports.parseWindow = parseWindow;
exports.findDate = findDate;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const endOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);
const inWindow = (d, from, to) => d >= from && d <= to;
exports.inWindow = inWindow;
/** Link texts that are navigation rather than an assignment's name. */
const answerless = (title) => !/^(view|open|submit|go|more|details|next|previous|home|calendar|courses?|dashboard|grades?|\d+)$/i.test(title.trim());
exports.answerless = answerless;
/** Weeks run Monday to Sunday. */
function parseWindow(prompt, now = new Date()) {
    const p = prompt.toLowerCase();
    const today = startOfDay(now);
    const monday = addDays(today, -((today.getDay() + 6) % 7));
    if (/\b(today|tonight)\b/.test(p))
        return { from: today, to: endOfDay(today), label: 'today' };
    if (/\btomorrow\b/.test(p))
        return { from: addDays(today, 1), to: endOfDay(addDays(today, 1)), label: 'tomorrow' };
    if (/\bnext week\b/.test(p))
        return { from: addDays(monday, 7), to: endOfDay(addDays(monday, 13)), label: 'next week' };
    if (/\bthis month\b/.test(p))
        return { from: today, to: endOfDay(new Date(now.getFullYear(), now.getMonth() + 1, 0)), label: 'this month' };
    if (/\bthis week\b/.test(p))
        return { from: monday, to: endOfDay(addDays(monday, 6)), label: 'this week' };
    if (/\b(overdue|past due|late|missing|missed)\b/.test(p))
        return { from: addDays(today, -120), to: now, label: 'and overdue' };
    if (/\b(this )?weekend\b/.test(p)) {
        const sat = addDays(monday, 5);
        return { from: today > sat ? today : sat, to: endOfDay(addDays(monday, 6)), label: 'this weekend' };
    }
    const by = p.match(/\b(?:before|by|until|through|thru)\s+(?:this\s+|next\s+)?(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/);
    if (by) {
        const ahead = (WEEKDAYS.indexOf(by[1]) - today.getDay() + 7) % 7 || 7;
        const end = addDays(today, /\bbefore\b/.test(by[0]) ? ahead - 1 : ahead);
        const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][WEEKDAYS.indexOf(by[1])];
        return { from: today, to: endOfDay(end), label: `${/\bbefore\b/.test(by[0]) ? 'before' : 'by'} ${day}` };
    }
    return { from: today, to: endOfDay(addDays(today, 14)), label: 'in the next two weeks' };
}
/** First due date mentioned in a piece of text. Prefers the date after the word "due". */
function findDate(source, now = new Date()) {
    const i = source.search(/\b(due|deadline|closes|until)\b/i);
    const t = (i >= 0 ? source.slice(i) : source).toLowerCase();
    const today = startOfDay(now);
    let day = null;
    let m;
    if ((m = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/)))
        day = new Date(+m[1], +m[2] - 1, +m[3]);
    else if ((m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?!\d)(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/)) && +m[2] <= 31)
        day = withYear(MONTHS.indexOf(m[1]), +m[2], m[3], now);
    else if ((m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,?\s+(\d{4}))?/)) && +m[1] <= 31)
        day = withYear(MONTHS.indexOf(m[2]), +m[1], m[3], now);
    // shortcut: slash dates are read month first, revisit if non-US portals are used
    else if ((m = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/)) && +m[1] <= 12 && +m[2] <= 31)
        day = withYear(+m[1] - 1, +m[2], m[3], now);
    else if (/\b(today|tonight)\b/.test(t))
        day = today;
    else if (/\btomorrow\b/.test(t))
        day = addDays(today, 1);
    else if ((m = t.match(/\b(sun|mon|tue|wed|thu|fri|sat)(?:day|sday|nesday|rsday|urday)?\b/)))
        day = addDays(today, (WEEKDAYS.indexOf(m[1]) - today.getDay() + 7) % 7);
    if (!day)
        return null;
    const c = t.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?/) || t.match(/\b(\d{1,2})()\s*(am|pm)\b/);
    let hour = 23;
    let minute = 59;
    if (c) {
        hour = +c[1] % (c[3] ? 12 : 24);
        if (c[3] === 'pm')
            hour += 12;
        minute = +(c[2] || 0);
    }
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
}
function withYear(month, date, year, now) {
    if (year)
        return new Date(+year < 100 ? 2000 + +year : +year, month, date);
    const d = new Date(now.getFullYear(), month, date);
    // "Jan 5" seen in December means next year.
    return now.getTime() - d.getTime() > 180 * 86_400_000 ? new Date(now.getFullYear() + 1, month, date) : d;
}
