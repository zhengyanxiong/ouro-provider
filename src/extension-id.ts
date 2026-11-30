/**
 * The Loom extension id this package registers.
 *
 * Kept in its own module so the client bundle can read it without pulling the
 * Loom runtime into the browser: `contract.ts` imports the Loom error class.
 */

/** Public Loom extension id this package registers. */
export const OUROBOROS_EXTENSION_ID = 'ouroboros'
