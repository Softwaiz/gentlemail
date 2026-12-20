const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
/** Whether it's written like an email address. */
export const isEmail = (s: string) => EMAIL_RE.test(s);
