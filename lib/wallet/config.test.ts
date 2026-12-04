import { describe, expect, it } from "vitest"
import {
  BALL_ODDS_BP,
  BALL_PRICES,
  SHINY_ODDS,
  isTrainerWalletEnabled,
  isWalletPayoutsEnabled,
  type WalletBall,
} from "@/lib/wallet/config"

const BALLS: WalletBall[] = ["poke", "great", "ultra", "master"]

describe("wallet config", () => {
  it("sums every ball's BALL_ODDS_BP to 10000", () => {
    for (const ball of BALLS) {
      const odds = BALL_ODDS_BP[ball]
      const sum =
        odds.common + odds.uncommon + odds.rare + odds.epic + odds.legendary
      expect(sum, `${ball} odds`).toBe(10000)
    }
  })

  it("keeps purchasable ball prices ascending", () => {
    expect(BALL_PRICES.poke).toBeLessThan(BALL_PRICES.great)
    expect(BALL_PRICES.great).toBeLessThan(BALL_PRICES.ultra)
  })

  it("does not make master purchasable with coins", () => {
    expect("master" in BALL_PRICES).toBe(false)
    expect(BALL_ODDS_BP.master.legendary).toBe(10000)
    expect(SHINY_ODDS.master).toBe(16)
  })

  it("defaults both feature flags to off", () => {
    expect(isTrainerWalletEnabled({})).toBe(false)
    expect(isWalletPayoutsEnabled({})).toBe(false)
    expect(isTrainerWalletEnabled({ TRAINER_WALLET_ENABLED: "false" })).toBe(false)
    expect(isWalletPayoutsEnabled({ TRAINER_WALLET_PAYOUTS_ENABLED: "1" })).toBe(
      false
    )
    expect(isTrainerWalletEnabled({ TRAINER_WALLET_ENABLED: "true" })).toBe(true)
    expect(isWalletPayoutsEnabled({ TRAINER_WALLET_PAYOUTS_ENABLED: "true" })).toBe(
      true
    )
  })
})
