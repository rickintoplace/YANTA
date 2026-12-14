// Synchronous identity for the calendar, AI and Pulse read models.
let account = '';
export const accountUri = () => account;
export const setCalendarAccount = id => { account = id ? 'yanta:' + id : ''; };
export const ownAccount = person => !!account && person?.uri === account;
