import { MOST_PINS } from "@local/apps/shared";

/** Why a pin wasn't kept, after "It isn't pinned: " or a name's "isn't pinned: ". */
export const PINS_FULL = `the sidebar holds ${MOST_PINS} pinned apps, so unpin one first.`;

/** What a Pin press says when the full sidebar dropped the app. */
export const notPinnedText = (name) => `${name} isn't pinned: ${PINS_FULL}`;
