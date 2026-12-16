import { useEffect, useReducer } from 'react'
import { MAP_BY_ID, randomClearingSuits, type ClearingSuit, type DeckId, type MapId } from './data/maps'
import { BOXES, FACTION_BY_ID, WIN_VP, isLegalSet, type Box, type FactionId, type Suit } from './data/factions'

export interface Player {
  faction: FactionId
  name: string
  vp: number
  dominance: Suit | null
  coalitionWith: FactionId | null
}

/** Has a VP marker on the score track (not removed by dominance or a coalition). */
export const onTrack = (p: Player) => !p.dominance && !p.coalitionWith

/** The other side of a coalition, in either direction. */
export function partnerOf(players: Player[], p: Player): Player | undefined {
  return players.find((x) => x.faction === p.coalitionWith) ?? players.find((x) => x.coalitionWith === p.faction)
}

/**
 * Grid slot (row-major) of each seat, clockwise: across the top row, down the right column,
 * then back up the left column. One-column layouts (2 players) just run top to bottom.
 */
export function seatSlots(n: number): number[] {
  if (n <= 2) return Array.from({ length: n }, (_, i) => i)
  const rows = Math.ceil(n / 2)
  const slots = [0]
  for (let r = 0; r < rows; r++) if (2 * r + 1 < n) slots.push(2 * r + 1)
  for (let r = rows - 1; r >= 1; r--) slots.push(2 * r)
  return slots
}

export const isVagabond = (f: FactionId) => f === 'vagabond' || f === 'vagabond2'

/**
 * Players a Vagabond may form a coalition with: 4+ players, at least 10 VP, no dominance card
 * or coalition of their own, and the target must have the fewest VP among everyone still on the
 * track (ties are the Vagabond's choice). A player already coalitioned into can't be picked.
 */
export function coalitionTargets(players: Player[], faction: FactionId): Player[] {
  const me = players.find((p) => p.faction === faction)
  if (!me || !isVagabond(faction) || players.length < 4) return []
  // Activating a dominance card is what forms the coalition, so holding one is fine.
  if (me.vp < 10 || me.coalitionWith) return []
  const others = players.filter((p) => p.faction !== faction && onTrack(p))
  if (!others.length) return []
  const low = Math.min(...others.map((p) => p.vp))
  return others.filter((p) => p.vp === low && !players.some((x) => x.coalitionWith === p.faction))
}

export interface LogEntry {
  faction: FactionId
  text: string
  round: number
  /** Index into turns of the turn this happened in. */
  turn?: number
}

export interface TurnRecord {
  faction: FactionId
  round: number
  ms: number
}

export interface Game {
  screen: 'pick' | 'woodland' | 'setup' | 'score' | 'stats'
  boxes: Record<Box, boolean>
  playerCount: number
  selected: FactionId[]
  /** Factions the group doesn't want in play; kept out of picks and random draws. */
  excluded: FactionId[]
  /** Factions players tapped in; randomize keeps these and rerolls the rest of the selection. */
  locked: FactionId[]
  /** In turn order, clockwise from the first player. Derived from seats and the first player. */
  players: Player[]
  /** Faction at each seat, clockwise around the table, starting at the top-left tile. */
  seats: FactionId[]
  round: number
  /** Index into players of whose turn it is. */
  turn: number
  /** Epoch ms when the game started. */
  startedAt: number
  /** Epoch ms when the current turn started. */
  turnStartedAt: number
  /** Finished turns, oldest first. */
  turns: TurnRecord[]
  /** Epoch ms when the game was ended, or 0 while it's being played. */
  endedAt: number
  log: LogEntry[]
  undo: { players: Player[]; seats: FactionId[]; log: LogEntry[]; round: number; turn: number; turns: TurnRecord[]; turnStartedAt: number; dominanceWin: FactionId | null }[]
  winnerSeen: boolean
  /** Player who won by holding a fulfilled dominance card into their next turn, if any. */
  dominanceWin: FactionId | null
  /** Player whose turn just started holding a dominance card; asked whether they really rule it. */
  dominanceCheck: FactionId | null
  map: MapId
  /** Suit of each clearing, or null to use the suits printed on the map. */
  clearings: ClearingSuit[] | null
  deck: DeckId
}

export type Action =
  | { type: 'toggleBox'; box: Box }
  | { type: 'setCount'; count: number }
  | { type: 'toggleFaction'; id: FactionId }
  | { type: 'setSelected'; ids: FactionId[] }
  | { type: 'toSetup' }
  | { type: 'toTurnOrder' }
  | { type: 'setMap'; map: MapId }
  | { type: 'rollWoodland'; map: MapId }
  | { type: 'dealClearings' }
  | { type: 'usePrintedSuits' }
  | { type: 'setDeck'; deck: DeckId }
  | { type: 'setName'; index: number; name: string }
  | { type: 'rollFirst' }
  | { type: 'swapSeats'; a: FactionId; b: FactionId }
  | { type: 'start' }
  | { type: 'back' }
  | { type: 'score'; faction: FactionId; delta: number }
  | { type: 'dominance'; faction: FactionId; suit: Suit | null }
  | { type: 'coalition'; faction: FactionId; with: FactionId | null }
  | { type: 'undo' }
  | { type: 'endTurn' }
  | { type: 'dismissWinner' }
  | { type: 'showWinner' }
  | { type: 'confirmDominance'; won: boolean }
  | { type: 'finish' }
  | { type: 'resume' }
  | { type: 'end' }

const STORAGE_KEY = 'rootcalc.game.v1'

function initial(): Game {
  return {
    screen: 'pick',
    boxes: Object.fromEntries(BOXES.map((b) => [b.id, true])) as Record<Box, boolean>,
    playerCount: 4,
    selected: [],
    excluded: [],
    locked: [],
    players: [],
    seats: [],
    round: 1,
    turn: 0,
    startedAt: 0,
    turnStartedAt: 0,
    turns: [],
    endedAt: 0,
    log: [],
    undo: [],
    winnerSeen: false,
    dominanceWin: null,
    dominanceCheck: null,
    map: 'autumn',
    clearings: null,
    deck: 'standard',
  }
}

function load(): Game {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      let g: Game = { ...initial(), ...JSON.parse(raw) }
      // Saves from older versions can hold a map or deal this version doesn't know.
      const m = MAP_BY_ID[g.map]
      if (!m || (g.clearings && g.clearings.length !== m.clearings.length)) g = { ...g, map: 'autumn', clearings: null }
      if (g.seats.length !== g.players.length) g = { ...g, seats: g.players.map((p) => p.faction) }
      if (g.screen === 'score' && !g.startedAt) g = { ...g, startedAt: Date.now() }
      if (g.screen === 'score' && !g.turnStartedAt) g = { ...g, turnStartedAt: Date.now() }
      if (g.screen === 'stats' && !g.endedAt) g = { ...g, endedAt: Date.now() }
      return g
    }
  } catch {
    // ignore unreadable storage
  }
  return initial()
}

function withUndo(g: Game): Game['undo'] {
  return [...g.undo, { players: g.players, seats: g.seats, log: g.log, round: g.round, turn: g.turn, turns: g.turns, turnStartedAt: g.turnStartedAt, dominanceWin: g.dominanceWin }].slice(-100)
}

/** Rebuilds turn order from the seats, clockwise from `first`, keeping the turn on the same faction. */
function reseat(g: Game, seats: FactionId[], first: FactionId): Game {
  const start = Math.max(0, seats.indexOf(first))
  const order = [...seats.slice(start), ...seats.slice(0, start)]
  const players = order.map((id) => g.players.find((p) => p.faction === id)!)
  const turnFaction = g.players[g.turn]?.faction
  return { ...g, seats, players, turn: Math.max(0, order.indexOf(turnFaction)) }
}

function updatePlayer(g: Game, id: FactionId, fn: (p: Player) => Player) {
  return g.players.map((p) => (p.faction === id ? fn(p) : p))
}

function reducer(g: Game, a: Action): Game {
  switch (a.type) {
    case 'toggleBox': {
      const boxes = { ...g.boxes, [a.box]: !g.boxes[a.box] }
      const selected = g.selected.filter((id) => boxes[FACTION_BY_ID[id].box])
      const mapGone = !boxes[MAP_BY_ID[g.map].box]
      return {
        ...g,
        boxes,
        selected: isLegalSet(selected) ? selected : selected.filter((id) => id !== 'vagabond2'),
        ...(mapGone ? { map: 'autumn' as const, clearings: null } : {}),
      }
    }
    case 'setCount':
      return { ...g, playerCount: a.count, selected: g.selected.slice(0, a.count) }
    case 'toggleFaction': {
      // Each tap cycles a faction: neutral → locked in → excluded → neutral. A random pick locks in on tap.
      if (g.excluded.includes(a.id)) return { ...g, excluded: g.excluded.filter((x) => x !== a.id) }
      const locked = g.locked.filter((id) => g.selected.includes(id))
      if (g.selected.includes(a.id) && !locked.includes(a.id)) return { ...g, locked: [...locked, a.id] }
      const blocked = g.selected.length >= g.playerCount || (a.id === 'vagabond2' && !g.selected.includes('vagabond'))
      if (!g.selected.includes(a.id) && !blocked) return { ...g, selected: [...g.selected, a.id], locked: [...locked, a.id] }
      // Dropping the first Vagabond also drops the second one.
      const drop = a.id === 'vagabond' ? ['vagabond', 'vagabond2'] : [a.id]
      return {
        ...g,
        excluded: [...g.excluded, a.id],
        selected: g.selected.filter((s) => !drop.includes(s)),
        locked: locked.filter((s) => !drop.includes(s)),
      }
    }
    case 'setSelected':
      return { ...g, selected: a.ids }
    case 'toSetup': {
      const old = new Map(g.players.map((p) => [p.faction, p.name]))
      const players = g.selected.map((f) => ({ faction: f, name: old.get(f) ?? '', vp: 0, dominance: null, coalitionWith: null }))
      return { ...g, screen: 'woodland', players, seats: players.map((p) => p.faction) }
    }
    case 'setName':
      return { ...g, players: g.players.map((p, i) => (i === a.index ? { ...p, name: a.name } : p)) }
    case 'rollFirst': {
      // Seating stays the same; a random player goes first and the rest follow clockwise.
      const first = g.seats[Math.floor(Math.random() * g.seats.length)]
      return reseat(g, g.seats, first)
    }
    case 'swapSeats': {
      const i = g.seats.indexOf(a.a)
      const j = g.seats.indexOf(a.b)
      if (i < 0 || j < 0 || i === j) return g
      const seats = [...g.seats]
      ;[seats[i], seats[j]] = [seats[j], seats[i]]
      return { ...reseat(g, seats, g.players[0].faction), undo: withUndo(g) }
    }
    case 'start':
      return {
        ...g,
        screen: 'score',
        round: 1,
        turn: 0,
        startedAt: Date.now(),
        turnStartedAt: Date.now(),
        turns: [],
        endedAt: 0,
        log: [],
        undo: [],
        winnerSeen: false,
        dominanceWin: null,
        dominanceCheck: null,
        players: g.players.map((p) => ({ ...p, vp: 0, dominance: null, coalitionWith: null })),
      }
    case 'toTurnOrder':
      return { ...g, screen: 'setup' }
    case 'setMap': {
      // Maps without printed suits always need a deal.
      const m = MAP_BY_ID[a.map]
      return { ...g, map: a.map, clearings: m.printed ? null : randomClearingSuits(m.clearings.length) }
    }
    case 'rollWoodland':
      return { ...g, map: a.map, clearings: randomClearingSuits(MAP_BY_ID[a.map].clearings.length) }
    case 'dealClearings':
      return { ...g, clearings: randomClearingSuits(MAP_BY_ID[g.map].clearings.length) }
    case 'usePrintedSuits':
      return { ...g, clearings: null }
    case 'setDeck':
      return { ...g, deck: a.deck }
    case 'back':
      return { ...g, screen: g.screen === 'score' ? 'setup' : g.screen === 'setup' ? 'woodland' : 'pick' }
    case 'score': {
      const p = g.players.find((x) => x.faction === a.faction)
      // A player holding a dominance card is off the score scale and can't score.
      if (!p || !onTrack(p)) return g
      const vp = Math.max(0, Math.min(WIN_VP, p.vp + a.delta))
      if (vp === p.vp) return g
      const change = vp - p.vp
      return {
        ...g,
        undo: withUndo(g),
        players: updatePlayer(g, a.faction, (x) => ({ ...x, vp })),
        log: [...g.log, { faction: a.faction, text: (change > 0 ? '+' : '−') + Math.abs(change), round: g.round, turn: g.turns.length }],
      }
    }
    case 'dominance': {
      // Playing a dominance card needs 10 VP and is never available to a Vagabond (they form a coalition instead).
      const p = g.players.find((x) => x.faction === a.faction)
      if (a.suit && (!p || p.coalitionWith || p.vp < 10 || isVagabond(a.faction))) return g
      return {
        ...g,
        undo: withUndo(g),
        players: updatePlayer(g, a.faction, (x) => ({ ...x, dominance: a.suit })),
        log: [...g.log, { faction: a.faction, text: a.suit ? `played ${a.suit} dominance` : 'dropped dominance', round: g.round }],
      }
    }
    case 'coalition': {
      // Coalitions are permanent: only forming one is allowed, never leaving.
      if (!a.with || !coalitionTargets(g.players, a.faction).some((x) => x.faction === a.with)) return g
      return {
        ...g,
        undo: withUndo(g),
        players: updatePlayer(g, a.faction, (x) => ({ ...x, coalitionWith: a.with, dominance: null })),
        log: [...g.log, { faction: a.faction, text: `formed a coalition with ${FACTION_BY_ID[a.with].short}`, round: g.round }],
      }
    }
    case 'undo': {
      const last = g.undo[g.undo.length - 1]
      if (!last) return g
      return { ...g, ...last, seats: last.seats ?? g.seats, undo: g.undo.slice(0, -1), winnerSeen: false, dominanceCheck: null }
    }
    case 'endTurn': {
      // Passing the turn back to the first player starts a new round.
      const turn = (g.turn + 1) % g.players.length
      const now = Date.now()
      // Holding a dominance card at the start of their turn: ask whether they really rule it.
      const dominant = g.players[turn].dominance ? g.players[turn].faction : null
      return {
        ...g,
        undo: withUndo(g),
        dominanceCheck: g.dominanceWin ? null : dominant,
        turn,
        round: turn === 0 ? g.round + 1 : g.round,
        turns: [...g.turns, { faction: g.players[g.turn].faction, round: g.round, ms: now - g.turnStartedAt }],
        turnStartedAt: now,
      }
    }
    case 'dismissWinner':
      return { ...g, winnerSeen: true }
    case 'showWinner':
      return { ...g, winnerSeen: false }
    case 'confirmDominance':
      if (!g.dominanceCheck) return g
      return a.won
        ? { ...g, dominanceWin: g.dominanceCheck, dominanceCheck: null, winnerSeen: false }
        : { ...g, dominanceCheck: null }
    case 'finish':
      return { ...g, screen: 'stats', endedAt: Date.now() }
    case 'resume': {
      // Time spent looking at the stats doesn't count towards the game or the turn.
      const paused = Date.now() - g.endedAt
      return { ...g, screen: 'score', endedAt: 0, startedAt: g.startedAt + paused, turnStartedAt: g.turnStartedAt + paused }
    }
    case 'end':
      return { ...initial(), boxes: g.boxes, playerCount: g.playerCount, excluded: g.excluded, map: g.map, clearings: g.clearings, deck: g.deck }
  }
}

export function useGame() {
  const [game, dispatch] = useReducer(reducer, undefined, load)
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(game))
    } catch {
      // storage full or blocked; the game still works for this session
    }
  }, [game])
  return [game, dispatch] as const
}

export function displayName(p: Player, short: string) {
  return p.name.trim() || short
}
