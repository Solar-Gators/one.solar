/**
 * A date box that acts on its day by itself (no Save button to wait for). While a year is being typed the browser reports a
 * change for every digit ("0002-12-01", "0020-12-01"…), so the first change is not the day somebody means.
 */
export const FIRST_DAY = '2000-01-01';
export const LAST_DAY = '2100-12-31';
/** A day with a whole, likely year: not one that is still being typed. */
export const wholeDay = (v) => /^\d{4}-\d\d-\d\d/.test(v || '') && v.slice(0, 10) >= FIRST_DAY && v.slice(0, 10) <= LAST_DAY;

/**
 * Calls take(day) once per answer: at one press for a day picked in the calendar (mouse or phone); for a typed one when the last
 * digit of its year is in, or with Enter. With `leaving`, also when the box is left. Returns { typed() }: the whole day that was typed
 * and not taken yet, or ''.
 */
export function bindDay(input, take, { leaving = false } = {}) {
  input.min ||= FIRST_DAY;
  input.max ||= LAST_DAY;
  let typing = false;
  let was = input.value;
  const typed = () => (typing && wholeDay(input.value) ? input.value : '');
  const use = () => {
    typing = false;
    take(input.value);
  };
  input.addEventListener('pointerdown', () => (typing = false));   // the calendar is opened with the mouse
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && input.value) {
      e.preventDefault();
      if (wholeDay(input.value)) use();
      else input.reportValidity();
    } else if (!['Enter', 'Escape', 'Tab', 'Shift'].includes(e.key)) typing = true;   // digits, and the arrows that step a day, month or year
  });
  input.addEventListener('change', () => {
    const yearDone = !!was && !wholeDay(was);   // its year was half typed until now
    was = input.value;
    if (wholeDay(input.value) && (!typing || yearDone)) use();
  });
  // (another window in front also leaves the box, but it stays the page's active one)
  if (leaving) input.addEventListener('blur', () => document.activeElement !== input && typed() && use());
  return { typed };
}
