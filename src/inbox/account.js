// Who is signed in, for synchronous callers (calendar, AI, Pulse, spaces).
// People in invitations are addressed as `yanta:<account id>` once their
// account is known, as `mailto:<address>` until then.
let account = '';
let address = '';

export const accountUri = () => account;
export const accountId = () => account.slice(6);
export const accountEmail = () => address;
export const setAccount = (id, email = '') => {
  account = id ? 'yanta:' + id : '';
  address = id ? String(email || '').toLowerCase() : '';
};
export const ownAccount = person => {
  const uri = String(person?.uri || '').toLowerCase();
  return (!!account && uri === account.toLowerCase()) || (!!address && uri === 'mailto:' + address);
};

export const emailUri = email => 'mailto:' + String(email).trim().toLowerCase();
export const isEmail = value => /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(String(value || '').trim());
/** The inbox address of a person ('' when they cannot be written to). */
export const addressOfPerson = person => {
  const uri = String(person?.uri || '');
  if (uri.startsWith('yanta:')) return uri.slice(6);
  return /^mailto:/i.test(uri) && isEmail(uri.slice(7)) ? uri.slice(7).toLowerCase() : '';
};
