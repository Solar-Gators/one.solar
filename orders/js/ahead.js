/**
 * Lists the top bar asks for just before a page is first drawn. If the page shows the same list, it takes that answer
 * instead of asking a second time. Only for the first drawing: main.js drops what's left after it, so a page drawn
 * again (after a save) always asks the database.
 */
let ahead = {};
export const askAhead = (name, ask) => (ahead[name] = ask());
/** That answer, once; or a new one. */
export const takeAhead = (name, ask) => {
  const asked = ahead[name];
  delete ahead[name];
  return asked || ask();
};
export const dropAhead = () => void (ahead = {});
