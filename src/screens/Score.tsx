import { useEffect, useLayoutEffect, useRef, useState, type Dispatch } from 'react'
import { FactionIcon } from '../components/FactionIcon'
import { FACTION_BY_ID, SUITS, WIN_VP, type FactionId } from '../data/factions'
import { coalitionTargets, displayName, isVagabond, onTrack, partnerOf, seatSlots, type Action, type Game, type Player } from '../game'

const HOLD_MS = 450

/** Ruler position for a score, as a CSS bottom offset. */
function y(v: number) {
  return `calc(18px + ${v / WIN_VP} * (100% - 36px))`
}

function formatDuration(ms: number) {
  const mins = Math.max(0, Math.floor(ms / 60000))
  return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`
}

function GameClock({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 10000)
    return () => window.clearInterval(id)
  }, [])
  return <small title="Game time">⏱ {formatDuration(now - since)}</small>
}

function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    const request = () => {
      if (document.visibilityState === 'visible' && 'wakeLock' in navigator) {
        navigator.wakeLock.request('screen').then((l) => (lock = l), () => {})
      }
    }
    request()
    document.addEventListener('visibilitychange', request)
    return () => {
      document.removeEventListener('visibilitychange', request)
      lock?.release()
    }
  }, [])
}

export function Score({ game, dispatch }: { game: Game; dispatch: Dispatch<Action> }) {
  useWakeLock()
  const [pad, setPad] = useState<FactionId | null>(null)
  const [showLog, setShowLog] = useState(false)
  const [showStandings, setShowStandings] = useState(false)
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [arrange, setArrange] = useState(false)
  const [picked, setPicked] = useState<FactionId | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  // Tile positions from just before a seat change, so the layout effect can slide them over.
  const before = useRef<Map<string, DOMRect>>(new Map())
  const order = game.players.map((p) => p.faction).join()

  const reseat = (a: Action) => {
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      before.current = new Map(
        [...(grid.current?.querySelectorAll<HTMLElement>('[data-faction]') ?? [])].map((el) => [el.dataset.faction!, el.getBoundingClientRect()]),
      )
    }
    dispatch(a)
  }

  useLayoutEffect(() => {
    const was = before.current
    before.current = new Map()
    if (!was.size) return
    grid.current?.querySelectorAll<HTMLElement>('[data-faction]').forEach((el) => {
      const a = was.get(el.dataset.faction!)
      if (!a) return
      const b = el.getBoundingClientRect()
      const dx = a.left - b.left
      const dy = a.top - b.top
      if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' })
    })
  }, [game.seats, order])
  const players = game.players
  const dominanceWinner = players.find((p) => p.faction === game.dominanceWin)
  const winner = dominanceWinner ?? players.find((p) => p.vp >= WIN_VP)
  const cols = players.length <= 2 ? 1 : 2
  const slots = seatSlots(players.length)
  // Seat index shown in each grid slot.
  const slotOrder = players.map((_, slot) => slots.indexOf(slot))
  const current = FACTION_BY_ID[players[game.turn]?.faction ?? players[0].faction]
  const next = players[(game.turn + 1) % players.length]
  const nextName = displayName(next, FACTION_BY_ID[next.faction].short)

  return (
    <div className="screen score">
      <header className="bar">
        <span className="round">
          Round {game.round} <GameClock since={game.startedAt} />
        </span>
        <button className="chip" disabled={!game.undo.length} onClick={() => dispatch({ type: 'undo' })}>
          ↶ Undo
        </button>
      </header>

      <LeadLine players={players} />

      <div className="sidewrap">
        <Ruler players={players} onOpen={() => setShowStandings(true)} />
        <div ref={grid} className={`grid g${players.length}`} style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
          {slotOrder.map((k) => {
            const p = players.find((x) => x.faction === game.seats[k])!
            return (
              <Tile
                key={p.faction}
                player={p}
                current={p.faction === players[game.turn]?.faction}
                first={p.faction === players[0].faction}
                partner={partnerOf(players, p)}
                arrange={arrange}
                picked={picked === p.faction}
                onAdd={() => (!onTrack(p) ? setPad(p.faction) : dispatch({ type: 'score', faction: p.faction, delta: 1 }))}
                onRemove={() => dispatch({ type: 'score', faction: p.faction, delta: -1 })}
                onHold={() => setPad(p.faction)}
                onSwap={(other) => {
                  reseat({ type: 'swapSeats', a: p.faction, b: other })
                  setPicked(null)
                }}
                onPick={() => (picked && picked !== p.faction ? (reseat({ type: 'swapSeats', a: picked, b: p.faction }), setPicked(null)) : setPicked(picked === p.faction ? null : p.faction))}
              />
            )
          })}
        </div>
      </div>

      {game.dominanceWin && winner ? (
        <button className="endturn" style={{ background: current.color, color: current.fg }} onClick={() => dispatch({ type: 'showWinner' })}>
          🏆 {displayName(winner, FACTION_BY_ID[winner.faction].short)} won by dominance
          <small>Tap to see the result</small>
        </button>
      ) : (
      <button
        className="endturn"
        style={{ background: current.color, color: current.fg }}
        disabled={arrange}
        onClick={() => dispatch({ type: 'endTurn' })}
      >
        <FactionIcon id={current.id} />
        End {displayName(players[game.turn], current.short)} turn
        <small>{game.turn === players.length - 1 ? `→ round ${game.round + 1}` : `→ ${nextName}`}</small>
      </button>
      )}

      <footer className="foot">
        <button onClick={() => setShowLog(true)}>☰ Log</button>
        <button onClick={() => { setArrange(!arrange); setPicked(null) }} aria-pressed={arrange}>
          {arrange ? '✓ Done' : '⇅ Seats'}
        </button>
        <button onClick={() => setConfirmEnd(true)}>⚑ End game</button>
      </footer>

      {pad && <Pad game={game} faction={pad} dispatch={dispatch} onClose={() => setPad(null)} />}

      {showStandings && <Standings game={game} onClose={() => setShowStandings(false)} />}

      {showLog && (
        <Sheet title="Score log" onClose={() => setShowLog(false)}>
          {game.log.length === 0 && <p className="why">No points scored yet.</p>}
          <ol className="log">
            {[...game.log].reverse().map((e, i) => {
              const f = FACTION_BY_ID[e.faction]
              return (
                <li key={i}>
                  <span className="dot sm" style={{ background: f.color, color: f.fg }}>
                    <FactionIcon id={f.id} />
                  </span>
                  <b>{f.short}</b> {e.text}
                  <small>round {e.round}</small>
                </li>
              )
            })}
          </ol>
        </Sheet>
      )}

      {confirmEnd && (
        <Sheet title="End this game?" onClose={() => setConfirmEnd(false)}>
          <p className="why">You'll see the game's stats, and can still come back to the table from there.</p>
          <div className="actions inline">
            <button className="btn ghost" onClick={() => setConfirmEnd(false)}>
              Keep playing
            </button>
            <button className="btn" onClick={() => dispatch({ type: 'finish' })}>
              End game
            </button>
          </div>
        </Sheet>
      )}

      {game.dominanceCheck && !game.dominanceWin && (() => {
        const p = players.find((x) => x.faction === game.dominanceCheck)!
        const f = FACTION_BY_ID[p.faction]
        const suit = SUITS.find((s) => s.id === p.dominance)
        return (
          <div className="scrim center">
            <div className="win" style={{ borderColor: f.color }}>
              <span className="dot big" style={{ background: f.color, color: f.fg }}>
                <FactionIcon id={f.id} />
              </span>
              <b>{displayName(p, f.name)} holds {suit?.emoji} {suit?.name ?? ''} dominance</b>
              <small>Do they rule the required clearings at the start of their turn?</small>
              <div className="actions inline">
                <button className="btn ghost" onClick={() => dispatch({ type: 'confirmDominance', won: false })}>
                  No, keep playing
                </button>
                <button className="btn" onClick={() => dispatch({ type: 'confirmDominance', won: true })}>
                  Yes, they win
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {winner && !game.winnerSeen && <Winner winner={winner} byDominance={!!dominanceWinner} players={players} round={game.round} startedAt={game.startedAt} dispatch={dispatch} />}
    </div>
  )
}

function LeadLine({ players: all }: { players: Player[] }) {
  const players = all.filter(onTrack)
  const top = Math.max(0, ...players.map((p) => p.vp))
  const leaders = players.filter((p) => p.vp === top)
  const f = FACTION_BY_ID[(leaders[0] ?? all[0]).faction]
  if (top === 0) {
    return (
      <div className="leadline">
        <b>Everyone at 0</b>
        <span>{WIN_VP} to win</span>
      </div>
    )
  }
  return (
    <div className="leadline">
      {leaders.length > 1 ? (
        <b>Tied for the lead</b>
      ) : (
        <b>
          <span className="dot sm" style={{ background: f.color, color: f.fg }}>
            <FactionIcon id={f.id} />
          </span>
          ★ {displayName(leaders[0], f.short)}
        </b>
      )}
      <span>{top >= WIN_VP ? 'Victory!' : `${leaders.length > 1 ? '' : 'leads · '}${WIN_VP - top} to win`}</span>
    </div>
  )
}

/** Highest first; a token steps sideways when another token in that column is within 3 points. */
function placeTokens(players: Player[], columns: number) {
  const placed: { col: number; vp: number }[] = []
  return players
    .filter(onTrack)
    .sort((a, b) => b.vp - a.vp)
    .map((p) => {
      let col = Array.from({ length: columns }, (_, c) => c).findIndex(
        (c) => !placed.some((q) => q.col === c && Math.abs(q.vp - p.vp) < 3),
      )
      if (col === -1) col = 0
      placed.push({ col, vp: p.vp })
      return { p, col }
    })
}

function Standings({ game, onClose }: { game: Game; onClose: () => void }) {
  const columns = ['44px', '54%']
  const marks = []
  for (let v = 0; v < WIN_VP; v++) {
    marks.push(<span key={'m' + v} className={'mk' + (v % 5 === 0 ? ' five' : '')} style={{ bottom: y(v) }} />)
    if (v % 5 === 0)
      marks.push(
        <span key={'l' + v} className="lb" style={{ bottom: y(v) }}>
          {v}
        </span>,
      )
  }
  return (
    <div className="standings" role="dialog" aria-label="Standings" onClick={onClose}>
      <header className="bar">
        <span>Standings</span>
        <small>
          Round {game.round} <GameClock since={game.startedAt} />
        </small>
        <button className="x" aria-label="Close standings" onClick={onClose}>
          ✕
        </button>
      </header>
      <LeadLine players={game.players} />
      <div className="bigr">
        {marks}
        <span className="flag" style={{ bottom: y(WIN_VP) }}>
          ⚑ {WIN_VP} wins
        </span>
        {placeTokens(game.players, columns.length).map(({ p, col }) => {
          const f = FACTION_BY_ID[p.faction]
          const suit = SUITS.find((x) => x.id === p.dominance)
          return (
            <span
              key={p.faction}
              className="pin"
              style={{ bottom: y(Math.min(p.vp, WIN_VP - 1)), left: columns[col], zIndex: p.vp >= WIN_VP ? 30 : 10 + col }}
            >
              <span className="tok" style={{ background: f.color, color: f.fg }}>
                <FactionIcon id={f.id} />
              </span>
              <span className="lab">
                <b>{suit ? suit.emoji : p.vp}</b>
                <small>{displayName(p, f.short)}</small>
              </span>
            </span>
          )
        })}
      </div>
      <p className="hint">Tap anywhere to go back</p>
    </div>
  )
}

function Ruler({ players, onOpen }: { players: Player[]; onOpen: () => void }) {
  const columns = [40, 72, 104]
  const tokens = placeTokens(players, columns.length)

  const marks = []
  for (let v = 0; v < WIN_VP; v++) {
    marks.push(<span key={'m' + v} className={'mk' + (v % 5 === 0 ? ' five' : '')} style={{ bottom: y(v) }} />)
    if (v % 5 === 0)
      marks.push(
        <span key={'l' + v} className="lb" style={{ bottom: y(v) }}>
          {v}
        </span>,
      )
  }

  return (
    <button className="ruler" aria-label="Score ruler, tap to see standings full screen" onClick={onOpen}>
      {marks}
      <span className="flag" style={{ bottom: y(WIN_VP) }}>
        ⚑ {WIN_VP}
      </span>
      {tokens.map(({ p, col }) => {
        const f = FACTION_BY_ID[p.faction]
        return (
          <span
            key={p.faction}
            className="tk2"
            title={`${f.name}: ${p.vp}`}
            style={{ bottom: y(Math.min(p.vp, WIN_VP - 0.6)), left: columns[col] - 14, background: f.color, color: f.fg, zIndex: p.vp >= WIN_VP ? 30 : 10 + col }}
          >
            <FactionIcon id={f.id} />
            <em>{p.vp}</em>
          </span>
        )
      })}
    </button>
  )
}

function Tile(props: {
  player: Player
  partner?: Player
  current: boolean
  first: boolean
  arrange: boolean
  picked: boolean
  onSwap: (other: FactionId) => void
  onPick: () => void
  onAdd: () => void
  onRemove: () => void
  onHold: () => void
}) {
  const { player: p, partner } = props
  const f = FACTION_BY_ID[p.faction]
  const timer = useRef<number | undefined>(undefined)
  const held = useRef(false)
  const suit = SUITS.find((s) => s.id === p.dominance)
  const inCoalition = !!p.coalitionWith

  const start = () => {
    held.current = false
    timer.current = window.setTimeout(() => {
      held.current = true
      props.onHold()
    }, HOLD_MS)
  }
  const cancel = () => window.clearTimeout(timer.current)
  const [drag, setDrag] = useState<{ x: number; y: number; moved: boolean } | null>(null)
  const origin = useRef({ x: 0, y: 0 })
  // The tile under the finger while dragging gets a highlight; set on the DOM so moves don't re-render the grid.
  const hover = (x: number, y: number) => {
    const el = document.elementsFromPoint(x, y).find((n): n is HTMLElement => n instanceof HTMLElement && !!n.dataset.faction && n.dataset.faction !== p.faction)
    document.querySelectorAll('.tile.over').forEach((t) => t !== el && t.classList.remove('over'))
    el?.classList.add('over')
    return el
  }

  if (props.arrange) {
    return (
      <div
        data-faction={p.faction}
        className={'tile arr' + (props.picked ? ' picked' : '') + (drag?.moved ? ' lift' : '')}
        style={{ background: f.color, color: f.fg, transform: drag?.moved ? `translate(${drag.x}px, ${drag.y}px)` : undefined, zIndex: drag ? 5 : undefined }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          origin.current = { x: e.clientX, y: e.clientY }
          setDrag({ x: 0, y: 0, moved: false })
        }}
        onPointerMove={(e) => {
          if (!drag) return
          const x = e.clientX - origin.current.x
          const y = e.clientY - origin.current.y
          setDrag({ x, y, moved: drag.moved || Math.hypot(x, y) > 8 })
          if (drag.moved || Math.hypot(x, y) > 8) hover(e.clientX, e.clientY)
        }}
        onPointerCancel={() => {
          document.querySelectorAll('.tile.over').forEach((t) => t.classList.remove('over'))
          setDrag(null)
        }}
        onPointerUp={(e) => {
          const moved = drag?.moved
          const target = moved ? hover(e.clientX, e.clientY) : undefined
          document.querySelectorAll('.tile.over').forEach((t) => t.classList.remove('over'))
          setDrag(null)
          if (!moved) return props.onPick()
          if (target) props.onSwap(target.dataset.faction as FactionId)
        }}
      >
        <span className="in">
          <FactionIcon id={f.id} className="ic" />
          <span className="fn">{displayName(p, f.short)}</span>
          {props.first && <span className="turn">★ Starts</span>}
        </span>
      </div>
    )
  }

  return (
    <div className={'tile' + (props.current ? ' current' : '')} style={{ background: f.color, color: f.fg }}>
      <span className="fill" style={{ height: suit || inCoalition ? 0 : `${(p.vp / WIN_VP) * 100}%` }} />
      <button
        className="hit"
        aria-label={`${f.name} ${p.vp} points. Tap to add one, hold for more`}
        onPointerDown={start}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onPointerCancel={cancel}
        onContextMenu={(e) => e.preventDefault()}
        onClick={() => {
          if (!held.current) props.onAdd()
          held.current = false
        }}
      >
        <span className="in">
          <FactionIcon id={f.id} className="ic" />
          {props.current && <span className="turn">▶ Turn</span>}
          <span className="fn">{displayName(p, f.short)}</span>
          {inCoalition ? null : suit ? (
            <span className="vp dom" title={`${suit.name} dominance`}>
              {suit.emoji}
            </span>
          ) : (
            <span className="vp">{p.vp}</span>
          )}
          {partner && <span className="coal">🤝 {FACTION_BY_ID[partner.faction].short}</span>}
        </span>
      </button>
      {f.losesVp && !suit && !inCoalition && (
        <button className="minus" aria-label={`Remove one point from ${f.name}`} onClick={props.onRemove}>
          −
        </button>
      )}
    </div>
  )
}

function Pad({ game, faction, dispatch, onClose }: { game: Game; faction: FactionId; dispatch: Dispatch<Action>; onClose: () => void }) {
  const p = game.players.find((x) => x.faction === faction)!
  const f = FACTION_BY_ID[faction]
  const targets = coalitionTargets(game.players, faction)
  const vagabond = isVagabond(faction)
  const add = (delta: number) => {
    dispatch({ type: 'score', faction, delta })
    onClose()
  }
  return (
    <Sheet title={`${f.name} · ${p.vp}`} onClose={onClose}>
      {p.coalitionWith ? (
        <p className="why">In a coalition: off the score scale. If {FACTION_BY_ID[p.coalitionWith].short} wins, so do you.</p>
      ) : p.dominance ? (
        <p className="why">Holding a dominance card: off the score scale. They win if it's still fulfilled on their next turn. Drop it to score again.</p>
      ) : (
      <div className="pad">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} onClick={() => add(n)}>
            +{n}
          </button>
        ))}
        {[-1, -2, -3].map((n) => (
          <button key={n} className="neg" onClick={() => add(n)}>
            −{-n}
          </button>
        ))}
        {[6, 7].map((n) => (
          <button key={n} onClick={() => add(n)}>
            +{n}
          </button>
        ))}
      </div>
      )}
      {!p.coalitionWith && !vagabond && (
      <>
      <div className="sub flat">Dominance card</div>
      {p.vp < 10 && !p.dominance && <p className="why">Needs 10 victory points to play a dominance card.</p>}
      <div className="pad four">
        {SUITS.filter((s) => s.id !== 'frog' || game.players.some((x) => x.faction === 'lilypad')).map((s) => (
          <button
            key={s.id}
            className={p.dominance === s.id ? 'on' : ''}
            disabled={p.vp < 10 && p.dominance !== s.id}
            onClick={() => {
              dispatch({ type: 'dominance', faction, suit: p.dominance === s.id ? null : s.id })
              onClose()
            }}
          >
            {s.emoji} {s.name}
          </button>
        ))}
      </div>
      </>
      )}
      {vagabond && (
        <>
          <div className="sub flat">Coalition with</div>
          {game.players.length < 4 && !p.coalitionWith && <p className="why">Coalitions are only available in 4+ player games.</p>}
          {!p.coalitionWith && targets.length === 0 && game.players.length >= 4 && (
            <p className="why">
              {p.vp < 10
                ? 'Needs 10 victory points to activate.'
                : 'No eligible player: the target must have the fewest VP and not be in a coalition.'}
            </p>
          )}
          {p.coalitionWith ? (
            <p className="why">Partnered with {FACTION_BY_ID[p.coalitionWith].name}. This can't be undone by leaving.</p>
          ) : (
            <div className="pad four">
              {targets.map((x) => (
                <button
                  key={x.faction}
                  onClick={() => {
                    dispatch({ type: 'coalition', faction, with: x.faction })
                    onClose()
                  }}
                >
                  {FACTION_BY_ID[x.faction].short}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </Sheet>
  )
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-hd">
          <h4>{title}</h4>
          <button className="x" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

function Winner({ winner, byDominance, players, round, startedAt, dispatch }: { winner: Player; byDominance: boolean; players: Player[]; round: number; startedAt: number; dispatch: Dispatch<Action> }) {
  const f = FACTION_BY_ID[winner.faction]
  const partner = partnerOf(players, winner)
  const [endedAt] = useState(Date.now)
  return (
    <div className="scrim center">
      <div className="win" style={{ borderColor: f.color }}>
        <span className="dot big" style={{ background: f.color, color: f.fg }}>
          <FactionIcon id={f.id} />
        </span>
        <b>
          {displayName(winner, f.name)}
          {partner ? ` and ${displayName(partner, FACTION_BY_ID[partner.faction].name)} win!` : ' wins!'}
        </b>
        <small>
          {byDominance
            ? `Won by dominance (${SUITS.find((s) => s.id === winner.dominance)?.name ?? ''}) in round ${round}`
            : `Reached ${WIN_VP} victory points in round ${round}`}{' '}
          · {formatDuration(endedAt - startedAt)}
        </small>
        <div className="actions inline">
          <button className="btn ghost" onClick={() => dispatch({ type: 'undo' })}>
            Oops, undo
          </button>
          <button className="btn ghost" onClick={() => dispatch({ type: 'dismissWinner' })}>
            See the table
          </button>
        </div>
        <div className="actions inline">
          <button className="btn" onClick={() => dispatch({ type: 'finish' })}>
            Game stats
          </button>
        </div>
      </div>
    </div>
  )
}
