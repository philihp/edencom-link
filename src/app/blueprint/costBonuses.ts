// The exact multipliers eve-industry's cost() expects, per its README's table.
// The library exports only cost() itself, so mapping game state onto these
// values stays our job — but the values are written once, here, for every
// caller: the MCP blueprint tools (explicit tool args, and a resolved
// structure) and the industry project bill (a fixed structure assumption).
//
// Pure: no I/O.
export const ROLE_BONUS = { none: 0, upwell: 0.01 } as const
export const RIG_BONUS = { none: 0, t1: 0.02, t2: 0.024 } as const
export const SEC_MULTIPLIER = { highsec: 1, lowsec: 1.9, nullsec: 2.1 } as const
