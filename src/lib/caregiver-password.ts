/**
 * Caregiver password policy.
 *
 * The real rule is enforced by Supabase Auth (`password_min_length` plus the
 * leaked-password check). These values mirror that policy in the forms so a
 * caregiver is stopped before a round trip, and in the error copy so the two can
 * never disagree. Change the project setting and this constant together.
 */
export const CAREGIVER_PASSWORD_MIN_LENGTH = 12;

/** Shown when Auth refuses a password as too weak. */
export const WEAK_PASSWORD_MESSAGE = "Пароль має містити щонайменше 12 символів.";
