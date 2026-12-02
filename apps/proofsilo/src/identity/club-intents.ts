/** Wallet/passkey toasts for club-shared profiles (all free signatures). */
export const CLUB_INTENTS = {
  memberKey: { title: "Make your club key", purpose: "club admins wrap the club key to it; the same signature re-makes it on any device", cost: "free signature" },
  link: { title: "Sign your club link", purpose: "members of clubs that accept this link can open your private profile for a year", cost: "free signature" },
} as const;
