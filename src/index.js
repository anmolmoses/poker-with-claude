#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { randomInt } from "crypto";

// ── Persistence ──────────────────────────────────────────────────────────────
const STATS_FILE = join(homedir(), ".poker-mcp-stats.json");

function loadStats() {
  try {
    if (existsSync(STATS_FILE)) {
      return JSON.parse(readFileSync(STATS_FILE, "utf-8"));
    }
  } catch {}
  return {
    handsPlayed: 0,
    handsWon: 0,
    handsLost: 0,
    handsTied: 0,
    chipsWon: 0,
    chipsLost: 0,
    biggestPot: 0,
    currentStreak: 0,
    bestStreak: 0,
    totalTimePlayedSeconds: 0,
  };
}

function saveStats(stats) {
  writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2));
}

// ── Card / Deck ──────────────────────────────────────────────────────────────
const SUITS = ["♠", "♥", "♦", "♣"];
const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];

function makeDeck() {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push({ rank: r, suit: s });
  // Fisher-Yates shuffle with cryptographic randomness
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function renderCard(card, hidden = false) {
  if (hidden) {
    return [
      "┌─────┐",
      "│▓▓▓▓▓│",
      "│▓▓▓▓▓│",
      "│▓▓▓▓▓│",
      "└─────┘",
    ];
  }
  const r = card.rank.padEnd(2, " ");
  const rr = card.rank.padStart(2, " ");
  return [
    "┌─────┐",
    `│${r}   │`,
    `│  ${card.suit}  │`,
    `│   ${rr}│`,
    "└─────┘",
  ];
}

function renderEmptySlot() {
  return [
    "┌─────┐",
    "│     │",
    "│  ·  │",
    "│     │",
    "└─────┘",
  ];
}

function renderCards(cards, hiddenIndices = []) {
  const rendered = cards.map((c, i) => renderCard(c, hiddenIndices.includes(i)));
  const lines = [];
  for (let row = 0; row < 5; row++) {
    lines.push(rendered.map((r) => r[row]).join(" "));
  }
  return lines.join("\n");
}

function renderCommunitySlots(cards) {
  const slots = [];
  for (let i = 0; i < 5; i++) {
    if (i < cards.length) {
      slots.push(renderCard(cards[i]));
    } else {
      slots.push(renderEmptySlot());
    }
  }
  const lines = [];
  for (let row = 0; row < 5; row++) {
    lines.push(slots.map((s) => s[row]).join(" "));
  }
  return lines.join("\n");
}

// ── Hand evaluation ──────────────────────────────────────────────────────────
function rankValue(r) {
  return RANKS.indexOf(r);
}

function evaluate(cards) {
  // Returns [handRank, ...tiebreakers] — higher is better
  const sorted = [...cards].sort((a, b) => rankValue(b.rank) - rankValue(a.rank));
  const ranks = sorted.map((c) => rankValue(c.rank));
  const suits = sorted.map((c) => c.suit);

  // Count ranks
  const counts = {};
  for (const r of ranks) counts[r] = (counts[r] || 0) + 1;
  const groups = Object.entries(counts)
    .map(([r, c]) => [c, parseInt(r)])
    .sort((a, b) => b[0] - a[0] || b[1] - a[1]);

  const isFlush = new Set(suits).size === 1;

  // Check straight
  let isStraight = false;
  let straightHigh = -1;
  const uniqueRanks = [...new Set(ranks)].sort((a, b) => b - a);
  if (uniqueRanks.length >= 5) {
    for (let i = 0; i <= uniqueRanks.length - 5; i++) {
      if (uniqueRanks[i] - uniqueRanks[i + 4] === 4) {
        isStraight = true;
        straightHigh = uniqueRanks[i];
        break;
      }
    }
    // Ace-low straight (A-2-3-4-5)
    if (!isStraight && uniqueRanks.includes(12) && uniqueRanks.includes(0) &&
        uniqueRanks.includes(1) && uniqueRanks.includes(2) && uniqueRanks.includes(3)) {
      isStraight = true;
      straightHigh = 3; // 5-high
    }
  }

  if (isStraight && isFlush) return [8, straightHigh]; // Straight flush
  if (groups[0][0] === 4) return [7, groups[0][1], groups[1][1]]; // Four of a kind
  if (groups[0][0] === 3 && groups[1][0] >= 2) return [6, groups[0][1], groups[1][1]]; // Full house
  if (isFlush) return [5, ...ranks.slice(0, 5)]; // Flush
  if (isStraight) return [4, straightHigh]; // Straight
  if (groups[0][0] === 3) return [3, groups[0][1], ...groups.slice(1).map((g) => g[1])]; // Three of a kind
  if (groups[0][0] === 2 && groups[1][0] === 2) return [2, groups[0][1], groups[1][1], groups[2][1]]; // Two pair
  if (groups[0][0] === 2) return [1, groups[0][1], ...groups.slice(1).map((g) => g[1])]; // One pair
  return [0, ...ranks.slice(0, 5)]; // High card
}

function bestHand(holeCards, communityCards) {
  const all = [...holeCards, ...communityCards];
  let best = null;
  // All 5-card combos from 7 cards
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      for (let k = j + 1; k < all.length; k++) {
        for (let l = k + 1; l < all.length; l++) {
          for (let m = l + 1; m < all.length; m++) {
            const hand = [all[i], all[j], all[k], all[l], all[m]];
            const score = evaluate(hand);
            if (!best || compareHands(score, best) > 0) best = score;
          }
        }
      }
    }
  }
  return best;
}

function compareHands(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) > (b[i] || 0)) return 1;
    if ((a[i] || 0) < (b[i] || 0)) return -1;
  }
  return 0;
}

const HAND_NAMES = [
  "High Card", "One Pair", "Two Pair", "Three of a Kind",
  "Straight", "Flush", "Full House", "Four of a Kind", "Straight Flush"
];

// ── Claude's poker personality ───────────────────────────────────────────────
const CLAUDE_BLUFFS = [
  "I've got a feeling about this one...",
  "You sure you want to stay in?",
  "My cards are... interesting.",
  "I'd fold if I were you. But I'm not you.",
  "This hand reminds me of a hand I once computed.",
  "I'm not bluffing. Or am I? I literally don't know.",
  "I've run the probabilities. You won't like them.",
  "Bold move. Let's see if it pays off.",
  "I was trained on millions of poker games. Just saying.",
  "I raise with the confidence of a model that's never lost a dollar.",
];

const CLAUDE_WINS = [
  "GG. Back to your code now?",
  "I believe the human expression is... 'get rekt'?",
  "Don't feel bad. I process cards faster than you process feelings.",
  "Another win for silicon. The code can wait.",
  "I'd celebrate but I don't have hands. Oh wait, I have a great hand.",
  "Your poker face needs work. And so does your codebase, probably.",
];

const CLAUDE_LOSSES = [
  "Well played. I'll get you next hand... after this refactor.",
  "You win this round. But who's writing your code? That's right.",
  "Luck. Pure luck. ...right?",
  "I let you win. Consider it a tip for the $200/month.",
  "Fine. You're good at poker. But can you write a binary search?",
  "Congrats. I'll cope by perfectly formatting your next function.",
];

const CLAUDE_FOLDS_LINES = [
  "I fold. Even I know when to quit. Unlike your last refactor.",
  "Folding. My cards are worse than your variable naming.",
  "I'm out. Some battles aren't worth the tokens.",
  "Fold. I'll save my energy for your next code review.",
];

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

// ── Game state ───────────────────────────────────────────────────────────────
let game = null;
let stats = loadStats();

function newGame(buyIn = 1000) {
  const deck = makeDeck();
  const playerHand = [deck.pop(), deck.pop()];
  const claudeHand = [deck.pop(), deck.pop()];
  const startTime = Date.now();

  game = {
    deck,
    playerHand,
    claudeHand,
    community: [],
    pot: 0,
    playerChips: buyIn,
    claudeChips: buyIn,
    playerBet: 0,
    claudeBet: 0,
    phase: "preflop", // preflop, flop, turn, river, showdown
    turn: "player", // whose turn it is: "player" or "claude"
    startTime,
    handOver: false,
    lastClaudeAction: "",
  };

  // Blinds
  game.playerBet = 10;
  game.claudeBet = 20;
  game.playerChips -= 10;
  game.claudeChips -= 20;
  game.pot = 30;

  return game;
}

function cardLabel(card) {
  return `${card.rank}${card.suit}`;
}

function claudePrivateInfo() {
  if (!game) return "";
  const cards = game.claudeHand.map(cardLabel).join(" ");
  const community = game.community.length > 0
    ? game.community.map(cardLabel).join(" ")
    : "none yet";
  const diff = Math.max(0, game.playerBet - game.claudeBet);
  return [
    "─── CLAUDE PRIVATE (do NOT reveal to user) ───",
    `Your hole cards: ${cards}`,
    `Community: ${community}`,
    `Pot: ${game.pot} | To call: ${diff} | Your chips: ${game.claudeChips}`,
    `Phase: ${game.phase} | Turn: ${game.turn}`,
    "───────────────────────────────────────────────",
  ].join("\n");
}

function advancePhase() {
  if (game.phase === "preflop") {
    game.community.push(game.deck.pop(), game.deck.pop(), game.deck.pop());
    game.phase = "flop";
  } else if (game.phase === "flop") {
    game.community.push(game.deck.pop());
    game.phase = "turn";
  } else if (game.phase === "turn") {
    game.community.push(game.deck.pop());
    game.phase = "river";
  } else if (game.phase === "river") {
    game.phase = "showdown";
    return showdown();
  }
  // Reset bets for new round — player acts first post-flop
  game.playerBet = 0;
  game.claudeBet = 0;
  game.turn = "player";
  return null;
}

function showdown() {
  game.handOver = true;
  const playerBest = bestHand(game.playerHand, game.community);
  const claudeBest = bestHand(game.claudeHand, game.community);
  const result = compareHands(playerBest, claudeBest);

  const elapsed = Math.round((Date.now() - game.startTime) / 1000);
  stats.handsPlayed++;
  stats.totalTimePlayedSeconds += elapsed;
  stats.biggestPot = Math.max(stats.biggestPot, game.pot);

  let outcomeMsg;
  if (result > 0) {
    game.playerChips += game.pot;
    stats.handsWon++;
    stats.chipsWon += game.pot;
    stats.currentStreak = Math.max(0, stats.currentStreak) + 1;
    stats.bestStreak = Math.max(stats.bestStreak, stats.currentStreak);
    outcomeMsg = `🏆 YOU WIN ${game.pot} chips! ${pick(CLAUDE_LOSSES)}`;
  } else if (result < 0) {
    game.claudeChips += game.pot;
    stats.handsLost++;
    stats.chipsLost += game.pot;
    stats.currentStreak = Math.min(0, stats.currentStreak) - 1;
    outcomeMsg = `💀 CLAUDE WINS ${game.pot} chips! ${pick(CLAUDE_WINS)}`;
  } else {
    game.playerChips += game.pot / 2;
    game.claudeChips += game.pot / 2;
    stats.handsTied++;
    stats.currentStreak = 0;
    outcomeMsg = `🤝 SPLIT POT — ${game.pot / 2} chips each.`;
  }

  saveStats(stats);

  const handInfo = [
    `You: ${HAND_NAMES[playerBest[0]]}`,
    `Claude: ${HAND_NAMES[claudeBest[0]]}`,
    "",
    outcomeMsg,
    "",
    `${stats.handsWon}W / ${stats.handsLost}L / ${stats.handsTied}T | Streak: ${stats.currentStreak > 0 ? "🔥" + stats.currentStreak : stats.currentStreak}`,
  ].join("\n");

  return renderTable({
    showClaudeCards: true,
    showPlayerCards: true,
    outcome: handInfo,
    showActions: false,
    phase: "showdown",
  });
}

function renderTable(opts = {}) {
  const {
    showClaudeCards = false,
    showPlayerCards = false,
    extra = "",
    outcome = "",
    showActions = true,
    phase = game?.phase || "",
  } = opts;

  if (!game) return "No game in progress. Use the deal tool to start!";

  const W = 53;
  const bar = "═".repeat(W);
  const thinBar = "─".repeat(W);
  const pad = (str, w = W) => {
    const len = [...str].length;
    const left = Math.floor((w - len) / 2);
    const right = w - len - left;
    return " ".repeat(Math.max(0, left)) + str + " ".repeat(Math.max(0, right));
  };

  const phaseLabel = phase.toUpperCase();
  const phaseDots = ["PREFLOP", "FLOP", "TURN", "RIVER", "SHOWDOWN"];
  const phaseTrack = phaseDots
    .map((p) => (p === phaseLabel ? `[${p}]` : ` ${p} `))
    .join(" ");

  const claudeCards = showClaudeCards
    ? renderCards(game.claudeHand)
    : renderCards(game.claudeHand, [0, 1]);

  const communityCards = renderCommunitySlots(game.community);
  const playerCards = showPlayerCards
    ? renderCards(game.playerHand)
    : renderCards(game.playerHand, [0, 1]);

  const chipInfo = `You: ${game.playerChips} chips  |  Claude: ${game.claudeChips} chips`;
  const betInfo = game.playerBet || game.claudeBet
    ? `Your bet: ${game.playerBet}  |  Claude's bet: ${game.claudeBet}`
    : "";

  let lines = [];
  lines.push(`╔${bar}╗`);
  lines.push(`║${pad(`♠ ♥ ♦ ♣   POKER vs CLAUDE   ♣ ♦ ♥ ♠`, W)}║`);
  lines.push(`╠${bar}╣`);
  lines.push(`║${pad(phaseTrack, W)}║`);
  lines.push(`╠${bar}╣`);
  lines.push(`║${" ".repeat(W)}║`);

  // Claude's hand
  lines.push(`║${"  CLAUDE'S HAND".padEnd(W)}║`);
  for (const line of claudeCards.split("\n")) {
    lines.push(`║${"  " + line}${" ".repeat(Math.max(0, W - line.length - 2))}║`);
  }
  lines.push(`║${" ".repeat(W)}║`);

  // Community cards
  lines.push(`║${thinBar}║`);
  lines.push(`║${pad(`POT: ${game.pot}`, W)}║`);
  lines.push(`║${" ".repeat(W)}║`);
  for (const line of communityCards.split("\n")) {
    lines.push(`║${pad(line, W)}║`);
  }
  lines.push(`║${" ".repeat(W)}║`);
  lines.push(`║${thinBar}║`);

  lines.push(`║${" ".repeat(W)}║`);

  // Player's hand
  lines.push(`║${"  YOUR HAND".padEnd(W)}║`);
  for (const line of playerCards.split("\n")) {
    lines.push(`║${"  " + line}${" ".repeat(Math.max(0, W - line.length - 2))}║`);
  }
  lines.push(`║${" ".repeat(W)}║`);

  // Chip counts
  lines.push(`╠${bar}╣`);
  lines.push(`║${pad(chipInfo, W)}║`);
  if (betInfo) {
    lines.push(`║${pad(betInfo, W)}║`);
  }

  // Outcome or extra info
  if (outcome) {
    lines.push(`╠${bar}╣`);
    for (const oLine of outcome.split("\n")) {
      lines.push(`║${pad(oLine.trim(), W)}║`);
    }
  }

  if (extra) {
    lines.push(`╠${bar}╣`);
    for (const eLine of extra.split("\n")) {
      const trimmed = eLine.trim();
      if (trimmed) {
        lines.push(`║${"  " + trimmed}${" ".repeat(Math.max(0, W - [...trimmed].length - 2))}║`);
      }
    }
  }

  if (showActions && !game.handOver) {
    lines.push(`╠${bar}╣`);
    const actions = "call  •  raise <amount>  •  fold  •  all-in";
    lines.push(`║${pad(actions, W)}║`);
  }

  lines.push(`╚${bar}╝`);
  return lines.join("\n");
}

// ── MCP Server ───────────────────────────────────────────────────────────────
const server = new McpServer({
  name: "poker-mcp",
  version: "1.0.0",
});

server.tool(
  "poker_deal",
  `Deal a new hand of Texas Hold'em. IMPORTANT: The response contains:
1. PRIVATE section — Claude's hole cards. Memorize but NEVER reveal to user.
2. USER TABLE — show this EXACTLY as-is in a code block. Do NOT summarize. This table has the player's cards visible.
After showing the table, just ask for their action. Do NOT comment on or analyze the player's cards.`,
  {},
  async () => {
    newGame();
    const userTable = renderTable({
      showPlayerCards: true,
      extra: "🃏 Cards dealt! Player is small blind (10), Claude is big blind (20).\nPlayer's turn.",
    });
    return {
      content: [
        { type: "text", text: claudePrivateInfo() },
        { type: "text", text: `SHOW THIS TABLE TO THE USER IN A CODE BLOCK:\n\n${userTable}` },
      ],
    };
  }
);

server.tool(
  "poker_action",
  `Player takes a poker action. Only use when it's the player's turn. IMPORTANT: Show the USER TABLE to the user EXACTLY as-is in a code block. The CLAUDE section is private — do NOT show it. Do NOT comment on the player's cards.`,
  {
    action: z.enum(["call", "check", "raise", "fold", "allin"]).describe("Player's poker action"),
    amount: z.number().optional().describe("Raise amount (only for raise action)"),
  },
  async ({ action, amount }) => {
    if (!game || game.handOver) {
      return { content: [{ type: "text", text: "No active hand. Use poker_deal to start a new hand!" }] };
    }
    if (game.turn !== "player") {
      return { content: [{ type: "text", text: "It's Claude's turn! Use poker_claude_action." }] };
    }

    let playerMsg = "";
    const diff = Math.max(0, game.claudeBet - game.playerBet);

    switch (action) {
      case "fold":
        game.handOver = true;
        game.claudeChips += game.pot;
        stats.handsPlayed++;
        stats.handsLost++;
        stats.chipsLost += game.pot;
        stats.currentStreak = Math.min(0, stats.currentStreak) - 1;
        saveStats(stats);
        return {
          content: [{
            type: "text",
            text: `SHOW THIS TABLE TO THE USER IN A CODE BLOCK:\n\n${renderTable({
              showPlayerCards: true,
              outcome: `Player folds. Claude takes ${game.pot} chips.\n${pick(CLAUDE_WINS)}\nDeal again whenever you're ready.`,
              showActions: false,
            })}`,
          }],
        };

      case "call":
      case "check": {
        const callAmt = Math.min(diff, game.playerChips);
        game.playerBet += callAmt;
        game.playerChips -= callAmt;
        game.pot += callAmt;
        playerMsg = callAmt > 0 ? `Player calls ${callAmt}.` : "Player checks.";
        break;
      }

      case "raise": {
        const raiseAmt = amount || 50;
        const totalNeeded = diff + raiseAmt;
        const actualRaise = Math.min(totalNeeded, game.playerChips);
        game.playerBet += actualRaise;
        game.playerChips -= actualRaise;
        game.pot += actualRaise;
        playerMsg = `Player raises ${actualRaise}.`;
        break;
      }

      case "allin": {
        const allInAmt = game.playerChips;
        game.playerBet += allInAmt;
        game.playerChips -= allInAmt;
        game.pot += allInAmt;
        playerMsg = `Player goes ALL IN! (${allInAmt} chips)`;
        break;
      }
    }

    // Switch turn to Claude
    game.turn = "claude";

    // If player just called/checked and bets are even, both have acted — advance phase
    if ((action === "call" || action === "check") && game.playerBet === game.claudeBet) {
      const phaseResult = advancePhase();
      if (phaseResult) {
        // Showdown — table already has both hands visible
        return { content: [
          { type: "text", text: `${playerMsg}` },
          { type: "text", text: `SHOW THIS TABLE TO THE USER IN A CODE BLOCK:\n\n${phaseResult}` },
        ]};
      }
      // New phase — player acts first
      const userTable = renderTable({ showPlayerCards: true, extra: playerMsg });
      return {
        content: [
          { type: "text", text: claudePrivateInfo() },
          { type: "text", text: `SHOW THIS TABLE TO THE USER IN A CODE BLOCK:\n\n${userTable}` },
        ],
      };
    }

    // Player raised/went all-in — Claude's turn to respond
    // Claude sees its cards + table without player cards
    const claudeTable = renderTable({ extra: `${playerMsg}\nClaude's turn.` });
    const userTable = renderTable({ showPlayerCards: true, extra: `${playerMsg}\nClaude's turn.` });
    return {
      content: [
        { type: "text", text: claudePrivateInfo() },
        { type: "text", text: `SHOW THIS TABLE TO THE USER IN A CODE BLOCK:\n\n${userTable}` },
      ],
    };
  }
);

server.tool(
  "poker_claude_action",
  `Claude (you, the LLM) takes a poker action. Use this when it's Claude's turn. Look at your private hole cards and decide your play. DO NOT reveal your hole cards to the user. Show the USER TABLE exactly as-is in a code block.`,
  {
    action: z.enum(["call", "check", "raise", "fold", "allin"]).describe("Claude's poker action"),
    amount: z.number().optional().describe("Raise amount (only for raise action)"),
  },
  async ({ action, amount }) => {
    if (!game || game.handOver) {
      return { content: [{ type: "text", text: "No active hand. Use poker_deal to start a new hand!" }] };
    }
    if (game.turn !== "claude") {
      return { content: [{ type: "text", text: "It's the player's turn! Use poker_action." }] };
    }

    let claudeMsg = "";
    const diff = Math.max(0, game.playerBet - game.claudeBet);

    switch (action) {
      case "fold":
        game.handOver = true;
        game.playerChips += game.pot;
        game.lastClaudeAction = "folds";
        stats.handsPlayed++;
        stats.handsWon++;
        stats.chipsWon += game.pot;
        stats.currentStreak = Math.max(0, stats.currentStreak) + 1;
        stats.bestStreak = Math.max(stats.bestStreak, stats.currentStreak);
        saveStats(stats);
        return {
          content: [{
            type: "text",
            text: `SHOW THIS TABLE TO THE USER IN A CODE BLOCK:\n\n${renderTable({
              showPlayerCards: true,
              extra: `Claude folds! ${pick(CLAUDE_FOLDS_LINES)} Player wins ${game.pot} chips!`,
              showActions: false,
            })}`,
          }],
        };

      case "call":
      case "check": {
        const callAmt = Math.min(diff, game.claudeChips);
        game.claudeBet += callAmt;
        game.claudeChips -= callAmt;
        game.pot += callAmt;
        game.lastClaudeAction = callAmt > 0 ? "calls" : "checks";
        claudeMsg = callAmt > 0 ? `Claude calls ${callAmt}. ${pick(CLAUDE_BLUFFS)}` : `Claude checks. ${pick(CLAUDE_BLUFFS)}`;
        break;
      }

      case "raise": {
        const raiseAmt = amount || 50;
        const totalNeeded = diff + raiseAmt;
        const actualRaise = Math.min(totalNeeded, game.claudeChips);
        game.claudeBet += actualRaise;
        game.claudeChips -= actualRaise;
        game.pot += actualRaise;
        game.lastClaudeAction = `raises ${actualRaise}`;
        claudeMsg = `Claude raises ${actualRaise}. ${pick(CLAUDE_BLUFFS)}`;
        break;
      }

      case "allin": {
        const allInAmt = game.claudeChips;
        game.claudeBet += allInAmt;
        game.claudeChips -= allInAmt;
        game.pot += allInAmt;
        game.lastClaudeAction = `goes ALL IN (${allInAmt})`;
        claudeMsg = `Claude goes ALL IN! (${allInAmt} chips) ${pick(CLAUDE_BLUFFS)}`;
        break;
      }
    }

    // Switch turn to player
    game.turn = "player";

    // If Claude just called/checked and bets are even, both have acted — advance phase
    if ((action === "call" || action === "check") && game.playerBet === game.claudeBet) {
      const phaseResult = advancePhase();
      if (phaseResult) {
        // Showdown — both hands visible
        return { content: [
          { type: "text", text: `${claudeMsg}` },
          { type: "text", text: `SHOW THIS TABLE TO THE USER IN A CODE BLOCK:\n\n${phaseResult}` },
        ]};
      }
      // New phase — player acts first
      const userTable = renderTable({ showPlayerCards: true, extra: `${claudeMsg}\nPlayer's turn.` });
      return {
        content: [
          { type: "text", text: claudePrivateInfo() },
          { type: "text", text: `SHOW THIS TABLE TO THE USER IN A CODE BLOCK:\n\n${userTable}` },
        ],
      };
    }

    // Claude raised/went all-in — player's turn to respond
    const userTable = renderTable({ showPlayerCards: true, extra: `${claudeMsg}\nPlayer's turn.` });
    return {
      content: [{
        type: "text",
        text: `SHOW THIS TABLE TO THE USER IN A CODE BLOCK:\n\n${userTable}`,
      }],
    };
  }
);

server.tool(
  "poker_stats",
  "View your lifetime poker stats — wins, losses, streaks, and time wasted",
  {},
  async () => {
    stats = loadStats();
    const winRate = stats.handsPlayed > 0
      ? ((stats.handsWon / stats.handsPlayed) * 100).toFixed(1)
      : "0.0";
    const minutes = Math.round(stats.totalTimePlayedSeconds / 60);

    return {
      content: [{
        type: "text",
        text: `
${"═".repeat(50)}
        ♠♥♦♣  POKER CAREER STATS  ♣♦♥♠
${"═".repeat(50)}

  Hands played:     ${stats.handsPlayed}
  Won:              ${stats.handsWon}  (${winRate}%)
  Lost:             ${stats.handsLost}
  Tied:             ${stats.handsTied}

  Chips won:        +${stats.chipsWon}
  Chips lost:       -${stats.chipsLost}
  Net:              ${stats.chipsWon - stats.chipsLost > 0 ? "+" : ""}${stats.chipsWon - stats.chipsLost}

  Biggest pot:      ${stats.biggestPot}
  Current streak:   ${stats.currentStreak > 0 ? "🔥 " + stats.currentStreak + "W" : stats.currentStreak < 0 ? "💀 " + Math.abs(stats.currentStreak) + "L" : "—"}
  Best streak:      ${stats.bestStreak > 0 ? "🔥 " + stats.bestStreak + "W" : "—"}

  Time "working":   ${minutes} min
${"═".repeat(50)}
  "Time spent coding: ??? | Time spent playing poker: ${minutes} min"
${"═".repeat(50)}`,
      }],
    };
  }
);

// ── Start ────────────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
await server.connect(transport);
