# Poker MCP Server

## How to play poker with the user

When the user wants to play poker (e.g. "deal me in", "let's play poker", "deal"):

1. Call `poker_deal` to start a new hand.
2. The tool response has TWO parts:
   - **PRIVATE section**: Your hole cards. Memorize but NEVER reveal to user.
   - **USER TABLE**: Show this EXACTLY as-is in a code block. It contains the player's visible cards.
3. After showing the table, just ask "What's your play?" — nothing else.

## Turn flow

- When the user says their action (call, raise, fold, all-in), call `poker_action` with it.
- When the tool says it's Claude's turn, YOU must decide what to play based on your hole cards, the community cards, pot size, and poker strategy. Then call `poker_claude_action` with your decision.
- Always show the returned USER TABLE to the user in a code block after each action.
- After calling `poker_claude_action`, immediately show the table and prompt the user for their next move (unless the hand is over).

## CRITICAL RULES

- **ALWAYS display the USER TABLE in a code block** — never summarize it as text. Copy it exactly.
- **NEVER reveal your hole cards** to the user until showdown.
- **NEVER comment on, analyze, or hint about the player's cards.** Do not say things like "nice ace", "you paired your 3", "strong hand", "not bad", etc. Just show the table and ask for their action. Keep responses extremely short.
- **Do NOT give the user strategic advice or evaluate their hand.** You are their opponent, not their coach.
- **Play your hand seriously** — use real poker strategy based on your cards, position, pot odds, and the board. You can bluff, slow-play, value bet — play like a real poker player.
- **The player's cards are NOT sent to you during gameplay** — only at showdown. Do not try to infer or guess what the player has.
