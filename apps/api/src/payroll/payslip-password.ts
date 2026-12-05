// Cryptographically secure payslip password generator.
// Uses node:crypto randomInt (CSPRNG) — never Math.random.
// Guarantees ≥1 char from each of the 4 character classes, then fills
// the remainder randomly, then Fisher-Yates shuffles the result.
// No shared mutable state; pure function.

import { randomInt } from 'node:crypto';

const UPPERCASE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWERCASE_CHARS = 'abcdefghijklmnopqrstuvwxyz';
const DIGIT_CHARS = '0123456789';
const SPECIAL_CHARS = '!@#$%^&*()-_=+[]{}|;:,.<>?';

const FULL_CHARSET = UPPERCASE_CHARS + LOWERCASE_CHARS + DIGIT_CHARS + SPECIAL_CHARS;

/** Pick one random character from a charset string using CSPRNG. */
function pickRandom(charset: string): string {
  return charset[randomInt(0, charset.length)]!;
}

/**
 * Fisher-Yates shuffle on a char array using CSPRNG.
 * Returns a new shuffled array (does not mutate input).
 */
function shuffleChars(chars: string[]): string[] {
  const result = [...chars];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    const swapTarget = result[i]!;
    result[i] = result[j]!;
    result[j] = swapTarget;
  }
  return result;
}

/**
 * Generate a cryptographically secure payslip password.
 *
 * @param length - Total password length. Must be ≥4 to accommodate one char
 *   from each of the 4 character classes. Defaults to 32.
 * @returns A random password string meeting the complexity requirements.
 */
export function generatePayslipPassword(length = 32): string {
  if (length < 4) {
    throw new RangeError('Password length must be at least 4 to satisfy all character classes');
  }

  // Guarantee at least one char from each class.
  const requiredChars = [
    pickRandom(UPPERCASE_CHARS),
    pickRandom(LOWERCASE_CHARS),
    pickRandom(DIGIT_CHARS),
    pickRandom(SPECIAL_CHARS),
  ];

  // Fill remaining positions from the full charset.
  const remainingCount = length - requiredChars.length;
  const remainingChars = Array.from({ length: remainingCount }, () => pickRandom(FULL_CHARSET));

  // Shuffle all characters so the guaranteed ones aren't always at fixed positions.
  const shuffled = shuffleChars([...requiredChars, ...remainingChars]);

  return shuffled.join('');
}
