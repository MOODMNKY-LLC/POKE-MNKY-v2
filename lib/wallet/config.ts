/**
 * Trainer Wallet constants and feature flags.
 * Odds mirrors SQL wallet_open_ball (display only). Flags default OFF.
 */

export const EARN = {
  match_played: 100,
  match_win: 100,
  match_sweep: 75,
  match_upset: 50,
  ko_each: 10,
  result_on_time: 25,
  win_streak_3plus: 50,
  pickem_correct: 20,
  daily_checkin: 10,
  daily_cap_per_week: 7,
  playoff_berth: 250,
  playoff_finals: 500,
  playoff_champion: 1000,
} as const

export const BALL_PRICES = {
  poke: 50,
  great: 125,
  ultra: 300,
} as const

export type PurchasableBall = keyof typeof BALL_PRICES
export type WalletBall = PurchasableBall | "master"

export type WalletRarity = "common" | "uncommon" | "rare" | "epic" | "legendary"

/** Basis-point odds per ball (must sum to 10000). Display mirror of SQL. */
export const BALL_ODDS_BP: Record<WalletBall, Record<WalletRarity, number>> = {
  poke: { common: 6000, uncommon: 2800, rare: 1000, epic: 180, legendary: 20 },
  great: { common: 3000, uncommon: 3700, rare: 2500, epic: 650, legendary: 150 },
  ultra: { common: 800, uncommon: 2700, rare: 4200, epic: 1800, legendary: 500 },
  master: { common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 10000 },
}

/** Shiny chance denominators (1/N). Display mirror of SQL. */
export const SHINY_ODDS: Record<WalletBall, number> = {
  poke: 128,
  great: 96,
  ultra: 64,
  master: 16,
}

export const LEDGER_REASON_LABELS: Record<string, string> = {
  match_played: "Match played",
  match_win: "Match win",
  match_sweep: "Sweep bonus",
  match_upset: "Upset bonus",
  match_kos: "KOs dealt",
  result_on_time: "On-time result",
  win_streak: "Win streak (3+)",
  pickem_correct: "Pick'em correct",
  daily_checkin: "Daily check-in",
  playoff_berth: "Playoff berth",
  playoff_finals: "Playoff finals",
  playoff_champion: "Playoff champion",
  ball_purchase: "Poké Ball purchase",
  wager_stake: "Wager stake",
  wager_payout: "Wager payout",
  admin_adjustment: "Admin adjustment",
  match_reversal: "Match reversal",
}

/** Cosmetic collection feature. Exact string "true" enables; anything else is OFF. */
export function isTrainerWalletEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return env.TRAINER_WALLET_ENABLED === "true"
}

/** Match/season payout posting. Exact string "true" enables; anything else is OFF. */
export function isWalletPayoutsEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return env.TRAINER_WALLET_PAYOUTS_ENABLED === "true"
}
