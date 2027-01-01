import { AVATARS } from '../data/avatars.js';
import {
  MODE_META,
  MODE_ORDER,
  MOST_LIKELY_TO,
  HOT_TAKES,
  NEVER_HAVE_I_EVER,
  TRUTHS,
  DARES,
  FAST_CATEGORIES,
  BOT_PROFILES,
  BOT_QUIPS
} from '../data/prompts.js';

export const ROUND_DURATIONS = {
  intro: 4200,
  most_likely_play: 22000,
  most_likely_reveal: 9500,
  hot_takes_play: 24000,
  hot_takes_reveal: 14000,
  nhie_play: 18000,
  nhie_count: 2600,
  nhie_reveal: 11000,
  tod_choose: 15000,
  tod_perform: 40000,
  tod_reveal: 9500,
  bomb_reveal: 9000,
  leaderboard: 7500
};

function defaultRng() {
  return Math.random();
}

function shuffled(arr, rng) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function sanitizeName(name) {
  const cleaned = String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 16);
  return cleaned || 'Player';
}

function sanitizeQuip(text) {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 70);
}

function makeFreshStats() {
  return {
    mostLikelyWins: 0,
    contrarianCount: 0,
    guiltyCount: 0,
    daresCompleted: 0,
    bombPasses: 0,
    bombExplosions: 0,
    roundsPlayed: 0
  };
}

function pickPromptText(deckKey, pool, deckState, rng) {
  if (!deckState[deckKey] || deckState[deckKey].length === 0) {
    deckState[deckKey] = shuffled(
      pool.map((_, idx) => idx),
      rng
    );
  }
  const index = deckState[deckKey].pop();
  return pool[index];
}

export class GameEngine {
  constructor(roomCode, options = {}) {
    this.rng = options.rng || defaultRng;
    this.now = options.now || (() => Date.now());
    this.botTimers = new Map();
    this.state = {
      roomCode: String(roomCode || 'TEST').toUpperCase(),
      phase: 'lobby', // lobby | round_intro | playing | reveal | leaderboard | finale
      settings: {
        totalRounds: 10, // 5 | 10 | 15 | 0 (endless)
        drinkingRules: true,
        enabledModes: [...MODE_ORDER]
      },
      players: [],
      roundIndex: 0, // 1-based while playing
      roundMode: null,
      roundData: null,
      phaseEndsAt: null,
      deckState: {},
      modeQueue: [],
      hotSeatQueue: [],
      reactions: [],
      lastReactionId: 0,
      awardedThisRound: false,
      finale: null,
      version: 1
    };
  }

  _touch() {
    this.state.version += 1;
  }

  _activePlayers() {
    return this.state.players.filter((p) => p.connected || p.isBot);
  }

  _connectedHumans() {
    return this.state.players.filter((p) => !p.isBot && p.connected);
  }

  _getPlayer(id) {
    return this.state.players.find((p) => p.id === id) || null;
  }

  _ensureVip() {
    const humans = this.state.players.filter((p) => !p.isBot);
    if (humans.length === 0) return;
    const currentVip = humans.find((p) => p.isVip && p.connected);
    if (currentVip) return;
    humans.forEach((p) => {
      p.isVip = false;
    });
    const candidate = humans.find((p) => p.connected) || humans[0];
    if (candidate) candidate.isVip = true;
  }

  _nextBotProfile() {
    const usedIds = new Set(this.state.players.map((p) => p.id));
    const available = BOT_PROFILES.find((b) => !usedIds.has(b.id));
    if (available) return available;
    const idx = this.state.players.filter((p) => p.isBot).length + 1;
    const avatar = AVATARS[idx % AVATARS.length];
    return { id: `bot-extra-${idx}-${Date.now()}`, name: `Bot ${idx}`, avatarId: avatar.id };
  }

  _resetDeltas() {
    this.state.players.forEach((p) => {
      p.lastDelta = 0;
    });
  }

  _addScore(player, delta) {
    if (!player) return;
    player.score += delta;
    player.lastDelta += delta;
    if (delta > 0) {
      player.streak = (player.streak || 0) + 1;
    } else if (delta < 0) {
      player.streak = 0;
    }
  }

  joinPlayer({ id, name, avatarId, isBot = false }) {
    if (!id) return { ok: false, error: 'Missing player id' };
    const existing = this._getPlayer(id);
    const chosenAvatar = AVATARS.find((a) => a.id === avatarId) || AVATARS[this.state.players.length % AVATARS.length];

    if (existing) {
      existing.connected = true;
      if (name) existing.name = sanitizeName(name);
      if (avatarId && AVATARS.some((a) => a.id === avatarId)) {
        existing.avatarId = chosenAvatar.id;
        existing.color = chosenAvatar.color;
      }
      this._ensureVip();
      this._touch();
      return { ok: true, reconnected: true, player: existing };
    }

    if (this.state.players.length >= 16) {
      return { ok: false, error: 'Room is full (max 16 players).' };
    }

    const player = {
      id,
      name: sanitizeName(name),
      avatarId: chosenAvatar.id,
      color: chosenAvatar.color,
      score: 0,
      lastDelta: 0,
      isVip: false,
      isBot: Boolean(isBot),
      connected: true,
      streak: 0,
      stats: makeFreshStats()
    };

    this.state.players.push(player);
    this._ensureVip();
    this._touch();
    return { ok: true, reconnected: false, player };
  }

  addBot() {
    const bot = this._nextBotProfile();
    return this.joinPlayer({ ...bot, isBot: true });
  }

  disconnectPlayer(id) {
    const player = this._getPlayer(id);
    if (!player || player.isBot) return false;
    player.connected = false;
    this._ensureVip();
    this._touch();
    this._checkAutoAdvance();
    return true;
  }

  removePlayer(id) {
    const idx = this.state.players.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    this.state.players.splice(idx, 1);
    this._ensureVip();
    this._touch();
    return true;
  }

  updateSettings(partial = {}) {
    if (this.state.phase !== 'lobby') return false;
    if (partial.totalRounds !== undefined) {
      const allowed = [0, 5, 10, 15];
      const val = Number(partial.totalRounds);
      if (allowed.includes(val)) this.state.settings.totalRounds = val;
    }
    if (partial.drinkingRules !== undefined) {
      this.state.settings.drinkingRules = Boolean(partial.drinkingRules);
    }
    if (Array.isArray(partial.enabledModes)) {
      const valid = partial.enabledModes.filter((m) => MODE_ORDER.includes(m));
      if (valid.length > 0) this.state.settings.enabledModes = [...new Set(valid)];
    }
    this._touch();
    return true;
  }

  toggleMode(modeId) {
    if (this.state.phase !== 'lobby' || !MODE_ORDER.includes(modeId)) return false;
    const set = new Set(this.state.settings.enabledModes);
    if (set.has(modeId)) {
      if (set.size === 1) return false; // Keep at least 1 mode enabled
      set.delete(modeId);
    } else {
      set.add(modeId);
    }
    this.state.settings.enabledModes = MODE_ORDER.filter((m) => set.has(m));
    this._touch();
    return true;
  }

  canStartGame() {
    return this._activePlayers().length >= 2 && this.state.settings.enabledModes.length >= 1;
  }

  startGame() {
    if (!this.canStartGame()) {
      return { ok: false, error: 'Add at least 2 players (or a bot) to start.' };
    }
    this.state.players.forEach((p) => {
      p.score = 0;
      p.lastDelta = 0;
      p.streak = 0;
      p.stats = makeFreshStats();
    });
    this.state.roundIndex = 0;
    this.state.modeQueue = [];
    this.state.hotSeatQueue = shuffled(
      this._activePlayers().map((p) => p.id),
      this.rng
    );
    this.state.finale = null;
    this.startNextRound();
    return { ok: true };
  }

  returnToLobby() {
    this.state.phase = 'lobby';
    this.state.roundIndex = 0;
    this.state.roundMode = null;
    this.state.roundData = null;
    this.state.phaseEndsAt = null;
    this.state.finale = null;
    this._resetDeltas();
    this._touch();
  }

  _nextMode() {
    const enabled = this.state.settings.enabledModes;
    if (this.state.modeQueue.length === 0) {
      this.state.modeQueue = shuffled(enabled, this.rng);
      // Avoid repeating the exact same mode back-to-back across shuffles when possible
      if (
        enabled.length > 1 &&
        this.state.modeQueue[this.state.modeQueue.length - 1] === this.state.roundMode
      ) {
        const tmp = this.state.modeQueue[0];
        this.state.modeQueue[0] = this.state.modeQueue[this.state.modeQueue.length - 1];
        this.state.modeQueue[this.state.modeQueue.length - 1] = tmp;
      }
    }
    return this.state.modeQueue.pop();
  }

  _nextHotSeatPlayer() {
    const activeIds = new Set(this._activePlayers().map((p) => p.id));
    this.state.hotSeatQueue = this.state.hotSeatQueue.filter((id) => activeIds.has(id));
    if (this.state.hotSeatQueue.length === 0) {
      this.state.hotSeatQueue = shuffled([...activeIds], this.rng);
    }
    return this.state.hotSeatQueue.pop();
  }

  _pickOtherPlayerName(excludeId) {
    const others = this._activePlayers().filter((p) => p.id !== excludeId);
    if (others.length === 0) return 'the person on your left';
    return others[Math.floor(this.rng() * others.length)].name;
  }

  startNextRound() {
    const total = this.state.settings.totalRounds;
    if (total > 0 && this.state.roundIndex >= total) {
      this._enterFinale();
      return;
    }
    this.state.roundIndex += 1;
    this.state.roundMode = this._nextMode();
    this.state.phase = 'round_intro';
    this.state.phaseEndsAt = this.now() + ROUND_DURATIONS.intro;
    this.state.awardedThisRound = false;
    this._resetDeltas();
    this._prepareRoundData(this.state.roundMode);
    this._touch();
  }

  _prepareRoundData(mode) {
    const now = this.now();
    this.botTimers.clear();

    if (mode === 'most_likely') {
      const prompt = pickPromptText('most_likely', MOST_LIKELY_TO, this.state.deckState, this.rng);
      this.state.roundData = {
        prompt,
        votes: {}, // voterId -> targetId
        tally: null,
        winners: [],
        drinkCallout: null
      };
    } else if (mode === 'hot_takes') {
      const prompt = pickPromptText('hot_takes', HOT_TAKES, this.state.deckState, this.rng);
      this.state.roundData = {
        prompt,
        votes: {}, // playerId -> 'agree' | 'bs'
        quips: [], // { playerId, text }
        submittedQuips: {}, // playerId -> text
        agreeIds: [],
        bsIds: [],
        loneWolfId: null,
        minorityIds: [],
        drinkCallout: null
      };
    } else if (mode === 'never_have_i_ever') {
      const prompt = pickPromptText('never_have_i_ever', NEVER_HAVE_I_EVER, this.state.deckState, this.rng);
      this.state.roundData = {
        prompt,
        votes: {}, // playerId -> 'guilty' | 'angel'
        revealStage: 'count', // count | exposed
        revealExposeAt: null,
        guiltyIds: [],
        angelIds: [],
        storyTargetId: null,
        loneGuiltyId: null,
        drinkCallout: null
      };
    } else if (mode === 'truth_or_dare') {
      const hotSeatId = this._nextHotSeatPlayer();
      const otherName = this._pickOtherPlayerName(hotSeatId);
      this.state.roundData = {
        subPhase: 'choose', // choose | perform | reveal
        hotSeatId,
        otherName,
        choice: null, // 'truth' | 'dare'
        autoPicked: false,
        prompt: null,
        bets: {}, // voterId -> 'truth' | 'dare'
        verdicts: {}, // voterId -> 'legend' | 'chicken'
        legendCount: 0,
        chickenCount: 0,
        passed: null,
        drinkCallout: null
      };
    } else if (mode === 'fast_categories') {
      const category = pickPromptText('fast_categories', FAST_CATEGORIES, this.state.deckState, this.rng);
      const active = this._activePlayers();
      const holder = active[Math.floor(this.rng() * active.length)];
      const fuseMs = 24000 + Math.floor(this.rng() * 14001); // 24s - 38s hidden fuse
      this.state.roundData = {
        category,
        holderId: holder ? holder.id : null,
        lastHolderId: null,
        passCount: 0,
        passHistory: [], // { fromId, toId, at }
        bsVotes: {}, // playerId -> true
        bsThreshold: Math.max(1, Math.ceil((Math.max(active.length, 2) - 1) / 2)),
        bsCalled: false,
        fuseStartedAt: null,
        fuseDurationMs: fuseMs,
        fuseEndsAt: now + fuseMs, // private! stripped from public state
        explodedOnId: null,
        survivorIds: [],
        drinkCallout: null
      };
    }
  }

  _beginPlaying() {
    const now = this.now();
    this.state.phase = 'playing';
    const mode = this.state.roundMode;
    const rd = this.state.roundData;

    this._activePlayers().forEach((p) => {
      p.stats.roundsPlayed = (p.stats.roundsPlayed || 0) + 1;
    });

    if (mode === 'most_likely') {
      this.state.phaseEndsAt = now + ROUND_DURATIONS.most_likely_play;
    } else if (mode === 'hot_takes') {
      this.state.phaseEndsAt = now + ROUND_DURATIONS.hot_takes_play;
    } else if (mode === 'never_have_i_ever') {
      this.state.phaseEndsAt = now + ROUND_DURATIONS.nhie_play;
    } else if (mode === 'truth_or_dare') {
      rd.subPhase = 'choose';
      this.state.phaseEndsAt = now + ROUND_DURATIONS.tod_choose;
    } else if (mode === 'fast_categories') {
      rd.fuseStartedAt = now;
      rd.fuseEndsAt = now + rd.fuseDurationMs;
      this.state.phaseEndsAt = null; // Hide exact fuse countdown!
    }

    this._scheduleBotActions(now);
    this._touch();
  }

  _scheduleBotActions(now) {
    this.botTimers.clear();
    const mode = this.state.roundMode;
    const rd = this.state.roundData;
    const bots = this.state.players.filter((p) => p.isBot);

    if (mode === 'most_likely' || mode === 'hot_takes' || mode === 'never_have_i_ever') {
      bots.forEach((b) => {
        const delay = 1400 + Math.floor(this.rng() * 2600);
        this.botTimers.set(`play:${b.id}`, now + delay);
      });
    } else if (mode === 'truth_or_dare') {
      if (rd.subPhase === 'choose') {
        bots.forEach((b) => {
          const delay = 1200 + Math.floor(this.rng() * 2200);
          this.botTimers.set(`tod_choose:${b.id}`, now + delay);
        });
      } else if (rd.subPhase === 'perform') {
        bots
          .filter((b) => b.id !== rd.hotSeatId)
          .forEach((b) => {
            const delay = 1800 + Math.floor(this.rng() * 3200);
            this.botTimers.set(`tod_verdict:${b.id}`, now + delay);
          });
      }
    } else if (mode === 'fast_categories') {
      const holder = this._getPlayer(rd.holderId);
      if (holder && holder.isBot) {
        const delay = 2200 + Math.floor(this.rng() * 2600);
        this.botTimers.set(`bomb_pass:${holder.id}`, now + delay);
      }
    }
  }

  _runBotAction(key) {
    const [kind, botId] = key.split(':');
    const bot = this._getPlayer(botId);
    if (!bot || !bot.isBot) return;
    const mode = this.state.roundMode;
    const rd = this.state.roundData;

    if (kind === 'play' && this.state.phase === 'playing') {
      if (mode === 'most_likely') {
        const active = this._activePlayers();
        const pick = active[Math.floor(this.rng() * active.length)];
        if (pick) this.submitVote(botId, { targetId: pick.id });
      } else if (mode === 'hot_takes') {
        const side = this.rng() < 0.5 ? 'agree' : 'bs';
        const quip = this.rng() < 0.45 ? BOT_QUIPS[Math.floor(this.rng() * BOT_QUIPS.length)] : '';
        this.submitHotTake(botId, { side, quip });
      } else if (mode === 'never_have_i_ever') {
        const choice = this.rng() < 0.52 ? 'guilty' : 'angel';
        this.submitNHIE(botId, { choice });
      }
    } else if (kind === 'tod_choose' && mode === 'truth_or_dare' && rd.subPhase === 'choose') {
      const choice = this.rng() < 0.5 ? 'truth' : 'dare';
      if (botId === rd.hotSeatId) {
        this.submitToDChoice(botId, choice);
      } else {
        this.submitToDBet(botId, choice);
      }
    } else if (kind === 'tod_verdict' && mode === 'truth_or_dare' && rd.subPhase === 'perform') {
      const verdict = this.rng() < 0.78 ? 'legend' : 'chicken';
      this.submitToDVerdict(botId, verdict);
    } else if (kind === 'bomb_pass' && mode === 'fast_categories' && this.state.phase === 'playing') {
      if (rd.holderId === botId) {
        if (rd.bsCalled) {
          this.clearBombBs(botId);
        }
        this.passBomb(botId);
      }
    }
  }

  tick(now = this.now()) {
    const prevVersion = this.state.version;

    // Expire old floating reactions (>4s)
    if (this.state.reactions.length > 0) {
      const fresh = this.state.reactions.filter((r) => now - r.at < 4000);
      if (fresh.length !== this.state.reactions.length) {
        this.state.reactions = fresh;
        this._touch();
      }
    }

    // Run due bot actions
    for (const [key, dueAt] of [...this.botTimers.entries()]) {
      if (now >= dueAt) {
        this.botTimers.delete(key);
        this._runBotAction(key);
      }
    }

    const phase = this.state.phase;
    const mode = this.state.roundMode;
    const rd = this.state.roundData;

    if (phase === 'round_intro' && this.state.phaseEndsAt && now >= this.state.phaseEndsAt) {
      this._beginPlaying();
    } else if (phase === 'playing') {
      if (mode === 'fast_categories' && rd && now >= rd.fuseEndsAt) {
        this._resolveFastCategories();
      } else if (mode === 'truth_or_dare' && rd && rd.subPhase === 'choose' && now >= this.state.phaseEndsAt) {
        // Timeout auto-picks dare
        this._lockToDChoice('dare', true);
      } else if (
        mode === 'truth_or_dare' &&
        rd &&
        rd.subPhase === 'perform' &&
        this.state.phaseEndsAt &&
        now >= this.state.phaseEndsAt
      ) {
        this._resolveToD();
      } else if (this.state.phaseEndsAt && now >= this.state.phaseEndsAt) {
        this._resolveCurrentRound();
      }
    } else if (phase === 'reveal') {
      if (
        mode === 'never_have_i_ever' &&
        rd &&
        rd.revealStage === 'count' &&
        rd.revealExposeAt &&
        now >= rd.revealExposeAt
      ) {
        rd.revealStage = 'exposed';
        this._touch();
      }
      if (this.state.phaseEndsAt && now >= this.state.phaseEndsAt) {
        this.state.phase = 'leaderboard';
        this.state.phaseEndsAt = now + ROUND_DURATIONS.leaderboard;
        this._touch();
      }
    } else if (phase === 'leaderboard' && this.state.phaseEndsAt && now >= this.state.phaseEndsAt) {
      this.startNextRound();
    }

    return this.state.version !== prevVersion;
  }

  // Host or VIP manual advance / skip
  advance() {
    const phase = this.state.phase;
    const mode = this.state.roundMode;
    const rd = this.state.roundData;

    if (phase === 'round_intro') {
      this._beginPlaying();
    } else if (phase === 'playing') {
      if (mode === 'truth_or_dare' && rd.subPhase === 'choose') {
        this._lockToDChoice('dare', true);
      } else if (mode === 'truth_or_dare' && rd.subPhase === 'perform') {
        this._resolveToD();
      } else if (mode === 'fast_categories') {
        this._resolveFastCategories();
      } else {
        this._resolveCurrentRound();
      }
    } else if (phase === 'reveal') {
      if (mode === 'never_have_i_ever' && rd.revealStage === 'count') {
        rd.revealStage = 'exposed';
        this._touch();
      } else {
        this.state.phase = 'leaderboard';
        this.state.phaseEndsAt = this.now() + ROUND_DURATIONS.leaderboard;
        this._touch();
      }
    } else if (phase === 'leaderboard') {
      this.startNextRound();
    }
  }

  // Reactions from phones
  addReaction(playerId, emoji) {
    const allowed = ['🔥', '💀', '🍻', '🧢', '🚩'];
    if (!allowed.includes(emoji)) return false;
    const player = this._getPlayer(playerId);
    this.state.lastReactionId += 1;
    this.state.reactions.push({
      id: this.state.lastReactionId,
      playerId,
      playerName: player ? player.name : 'Someone',
      color: player ? player.color : '#FFB703',
      emoji,
      lane: Math.floor(this.rng() * 82) + 8, // horizontal % for TV float
      at: this.now()
    });
    if (this.state.reactions.length > 24) {
      this.state.reactions = this.state.reactions.slice(-24);
    }
    this._touch();
    return true;
  }

  // ── Mode 1: Most Likely To ──
  submitVote(playerId, { targetId }) {
    if (this.state.phase !== 'playing' || this.state.roundMode !== 'most_likely') return false;
    if (!this._getPlayer(playerId) || !this._getPlayer(targetId)) return false;
    this.state.roundData.votes[playerId] = targetId;
    this._touch();
    this._checkAutoAdvance();
    return true;
  }

  // ── Mode 2: Hot Takes ──
  submitHotTake(playerId, { side, quip }) {
    if (this.state.phase !== 'playing' || this.state.roundMode !== 'hot_takes') return false;
    if (!this._getPlayer(playerId)) return false;
    if (side !== 'agree' && side !== 'bs') return false;
    this.state.roundData.votes[playerId] = side;
    const cleanQuip = sanitizeQuip(quip);
    if (cleanQuip) {
      this.state.roundData.submittedQuips[playerId] = cleanQuip;
    }
    this._touch();
    this._checkAutoAdvance();
    return true;
  }

  // ── Mode 3: Never Have I Ever ──
  submitNHIE(playerId, { choice }) {
    if (this.state.phase !== 'playing' || this.state.roundMode !== 'never_have_i_ever') return false;
    if (!this._getPlayer(playerId)) return false;
    if (choice !== 'guilty' && choice !== 'angel') return false;
    this.state.roundData.votes[playerId] = choice;
    this._touch();
    this._checkAutoAdvance();
    return true;
  }

  // ── Mode 4: Truth or Dare ──
  submitToDChoice(playerId, choice) {
    const rd = this.state.roundData;
    if (this.state.phase !== 'playing' || this.state.roundMode !== 'truth_or_dare') return false;
    if (rd.subPhase !== 'choose' || playerId !== rd.hotSeatId) return false;
    if (choice !== 'truth' && choice !== 'dare') return false;
    this._lockToDChoice(choice, false);
    return true;
  }

  submitToDBet(playerId, bet) {
    const rd = this.state.roundData;
    if (this.state.phase !== 'playing' || this.state.roundMode !== 'truth_or_dare') return false;
    if (rd.subPhase !== 'choose' || playerId === rd.hotSeatId) return false;
    if (bet !== 'truth' && bet !== 'dare') return false;
    if (!this._getPlayer(playerId)) return false;
    rd.bets[playerId] = bet;
    this._touch();
    return true;
  }

  _lockToDChoice(choice, autoPicked) {
    const rd = this.state.roundData;
    if (rd.subPhase !== 'choose') return;
    rd.choice = choice;
    rd.autoPicked = autoPicked;
    rd.subPhase = 'perform';
    const pool = choice === 'truth' ? TRUTHS : DARES;
    const raw = pickPromptText(choice === 'truth' ? 'truths' : 'dares', pool, this.state.deckState, this.rng);
    rd.prompt = raw.replaceAll('{other}', rd.otherName);
    this.state.phaseEndsAt = this.now() + ROUND_DURATIONS.tod_perform;
    this._scheduleBotActions(this.now());
    this._touch();
  }

  submitToDVerdict(playerId, verdict) {
    const rd = this.state.roundData;
    if (this.state.phase !== 'playing' || this.state.roundMode !== 'truth_or_dare') return false;
    if (rd.subPhase !== 'perform' || playerId === rd.hotSeatId) return false;
    if (verdict !== 'legend' && verdict !== 'chicken') return false;
    if (!this._getPlayer(playerId)) return false;
    rd.verdicts[playerId] = verdict;
    this._touch();
    this._checkAutoAdvance();
    return true;
  }

  // ── Mode 5: Fast Categories (Pass-the-Bomb) ──
  passBomb(playerId, targetId = null) {
    const rd = this.state.roundData;
    if (this.state.phase !== 'playing' || this.state.roundMode !== 'fast_categories') return { ok: false, reason: 'not_playing' };
    if (playerId !== rd.holderId) return { ok: false, reason: 'not_holder' };
    if (rd.bsCalled) return { ok: false, reason: 'bs_active' };

    const active = this._activePlayers();
    const candidates = active.filter((p) => p.id !== playerId);
    if (candidates.length === 0) return { ok: false, reason: 'no_target' };

    let next = null;
    if (targetId && candidates.some((c) => c.id === targetId)) {
      next = candidates.find((c) => c.id === targetId);
    } else {
      // Pass around circle, avoiding bouncing straight back to last holder if >= 3 players
      const nonLast = candidates.filter((c) => c.id !== rd.lastHolderId);
      const pool = nonLast.length > 0 ? nonLast : candidates;
      next = pool[Math.floor(this.rng() * pool.length)];
    }

    const passer = this._getPlayer(playerId);
    this._addScore(passer, 75);
    passer.stats.bombPasses = (passer.stats.bombPasses || 0) + 1;

    rd.lastHolderId = playerId;
    rd.holderId = next.id;
    rd.passCount += 1;
    rd.bsVotes = {};
    rd.bsCalled = false;
    rd.passHistory.push({ fromId: playerId, toId: next.id, at: this.now() });
    if (rd.passHistory.length > 8) rd.passHistory.shift();

    // If next holder is a bot, schedule automatic pass
    this.botTimers.clear();
    if (next.isBot) {
      const delay = 2000 + Math.floor(this.rng() * 2400);
      this.botTimers.set(`bomb_pass:${next.id}`, this.now() + delay);
    }

    this._touch();
    return { ok: true, nextHolderId: next.id };
  }

  callBombBs(playerId) {
    const rd = this.state.roundData;
    if (this.state.phase !== 'playing' || this.state.roundMode !== 'fast_categories') return false;
    if (playerId === rd.holderId || !this._getPlayer(playerId)) return false;
    rd.bsVotes[playerId] = true;
    const activeCount = this._activePlayers().length;
    rd.bsThreshold = Math.max(1, Math.ceil((Math.max(activeCount, 2) - 1) / 2));
    if (Object.keys(rd.bsVotes).length >= rd.bsThreshold) {
      rd.bsCalled = true;
    }
    this._touch();
    return true;
  }

  clearBombBs(playerId) {
    const rd = this.state.roundData;
    if (this.state.phase !== 'playing' || this.state.roundMode !== 'fast_categories') return false;
    if (playerId !== rd.holderId && !this._getPlayer(playerId)?.isVip) return false;
    rd.bsVotes = {};
    rd.bsCalled = false;
    this._touch();
    return true;
  }

  _checkAutoAdvance() {
    if (this.state.phase !== 'playing') return;
    const mode = this.state.roundMode;
    const rd = this.state.roundData;
    const active = this._activePlayers();
    if (active.length === 0) return;

    if (mode === 'most_likely' || mode === 'hot_takes' || mode === 'never_have_i_ever') {
      const allDone = active.every((p) => Boolean(rd.votes[p.id]));
      if (allDone) this._resolveCurrentRound();
    } else if (mode === 'truth_or_dare' && rd.subPhase === 'perform') {
      const voters = active.filter((p) => p.id !== rd.hotSeatId);
      if (voters.length > 0 && voters.every((p) => Boolean(rd.verdicts[p.id]))) {
        this._resolveToD();
      }
    }
  }

  _resolveCurrentRound() {
    const mode = this.state.roundMode;
    if (mode === 'most_likely') this._resolveMostLikely();
    else if (mode === 'hot_takes') this._resolveHotTakes();
    else if (mode === 'never_have_i_ever') this._resolveNHIE();
    else if (mode === 'truth_or_dare') this._resolveToD();
    else if (mode === 'fast_categories') this._resolveFastCategories();
  }

  _resolveMostLikely() {
    if (this.state.awardedThisRound) return;
    this.state.awardedThisRound = true;
    const rd = this.state.roundData;
    const tally = {};
    Object.values(rd.votes).forEach((targetId) => {
      tally[targetId] = (tally[targetId] || 0) + 1;
    });
    const maxVotes = Math.max(0, ...Object.values(tally));
    const winners = maxVotes > 0 ? Object.keys(tally).filter((id) => tally[id] === maxVotes) : [];

    winners.forEach((id) => {
      const p = this._getPlayer(id);
      if (p) {
        this._addScore(p, 200);
        p.stats.mostLikelyWins = (p.stats.mostLikelyWins || 0) + 1;
      }
    });
    Object.entries(rd.votes).forEach(([voterId, targetId]) => {
      if (winners.includes(targetId)) {
        const voter = this._getPlayer(voterId);
        this._addScore(voter, 150);
      }
    });

    rd.tally = tally;
    rd.winners = winners;
    if (this.state.settings.drinkingRules && winners.length > 0) {
      const names = winners.map((id) => this._getPlayer(id)?.name || '?').join(' & ');
      rd.drinkCallout = `${names}: take a sip — the room has spoken.`;
    }
    this.state.phase = 'reveal';
    this.state.phaseEndsAt = this.now() + ROUND_DURATIONS.most_likely_reveal;
    this.botTimers.clear();
    this._touch();
  }

  _resolveHotTakes() {
    if (this.state.awardedThisRound) return;
    this.state.awardedThisRound = true;
    const rd = this.state.roundData;
    const agreeIds = [];
    const bsIds = [];
    Object.entries(rd.votes).forEach(([pid, side]) => {
      if (side === 'agree') agreeIds.push(pid);
      else if (side === 'bs') bsIds.push(pid);
    });

    let minorityIds = [];
    let loneWolfId = null;

    if (agreeIds.length > 0 && bsIds.length > 0) {
      if (agreeIds.length > bsIds.length) {
        agreeIds.forEach((id) => this._addScore(this._getPlayer(id), 150));
        minorityIds = bsIds;
      } else if (bsIds.length > agreeIds.length) {
        bsIds.forEach((id) => this._addScore(this._getPlayer(id), 150));
        minorityIds = agreeIds;
      } else {
        // Deadlock tie! Both sides get points for chaos
        agreeIds.forEach((id) => this._addScore(this._getPlayer(id), 100));
        bsIds.forEach((id) => this._addScore(this._getPlayer(id), 100));
      }
      if (minorityIds.length === 1) {
        loneWolfId = minorityIds[0];
        const wolf = this._getPlayer(loneWolfId);
        this._addScore(wolf, 250);
        if (wolf) wolf.stats.contrarianCount = (wolf.stats.contrarianCount || 0) + 1;
      } else {
        minorityIds.forEach((id) => {
          const p = this._getPlayer(id);
          if (p) p.stats.contrarianCount = (p.stats.contrarianCount || 0) + 1;
        });
      }
    } else if (agreeIds.length > 0 || bsIds.length > 0) {
      // Unanimous room
      const all = agreeIds.length > 0 ? agreeIds : bsIds;
      all.forEach((id) => this._addScore(this._getPlayer(id), 100));
    }

    rd.agreeIds = agreeIds;
    rd.bsIds = bsIds;
    rd.minorityIds = minorityIds;
    rd.loneWolfId = loneWolfId;
    rd.quips = shuffled(
      Object.entries(rd.submittedQuips).map(([playerId, text]) => ({ playerId, text })),
      this.rng
    );

    if (loneWolfId) {
      const name = this._getPlayer(loneWolfId)?.name || 'Lone Wolf';
      rd.drinkCallout = this.state.settings.drinkingRules
        ? `BRAVE VILLAIN: ${name} stands alone! 20s to defend it — then sip.`
        : `BRAVE VILLAIN: ${name} stands alone! 20s to defend your take.`;
    } else if (minorityIds.length > 0 && this.state.settings.drinkingRules) {
      rd.drinkCallout = 'Minority Trial: defend your take in 20 seconds or take a drink.';
    } else if (agreeIds.length === bsIds.length && agreeIds.length > 0) {
      rd.drinkCallout = this.state.settings.drinkingRules
        ? 'Perfect 50/50 split — everybody takes a sip for the chaos!'
        : 'Perfect 50/50 split — room divided!';
    }

    this.state.phase = 'reveal';
    this.state.phaseEndsAt = this.now() + ROUND_DURATIONS.hot_takes_reveal;
    this.botTimers.clear();
    this._touch();
  }

  _resolveNHIE() {
    if (this.state.awardedThisRound) return;
    this.state.awardedThisRound = true;
    const rd = this.state.roundData;
    const guiltyIds = [];
    const angelIds = [];

    Object.entries(rd.votes).forEach(([pid, choice]) => {
      if (choice === 'guilty') guiltyIds.push(pid);
      else if (choice === 'angel') angelIds.push(pid);
    });

    let loneGuiltyId = null;
    if (guiltyIds.length === 1) {
      loneGuiltyId = guiltyIds[0];
      const p = this._getPlayer(loneGuiltyId);
      this._addScore(p, 250);
      if (p) p.stats.guiltyCount = (p.stats.guiltyCount || 0) + 1;
    } else {
      guiltyIds.forEach((id) => {
        const p = this._getPlayer(id);
        this._addScore(p, 100);
        if (p) p.stats.guiltyCount = (p.stats.guiltyCount || 0) + 1;
      });
    }

    const storyTargetId =
      guiltyIds.length > 0
        ? guiltyIds[Math.floor(this.rng() * guiltyIds.length)]
        : null;

    rd.guiltyIds = guiltyIds;
    rd.angelIds = angelIds;
    rd.loneGuiltyId = loneGuiltyId;
    rd.storyTargetId = storyTargetId;
    rd.revealStage = 'count';
    rd.revealExposeAt = this.now() + ROUND_DURATIONS.nhie_count;

    if (loneGuiltyId) {
      const name = this._getPlayer(loneGuiltyId)?.name || 'One legend';
      rd.drinkCallout = this.state.settings.drinkingRules
        ? `ZERO SHAME: Only ${name} confessed! Sip & drop the full story.`
        : `ZERO SHAME: Only ${name} confessed! Drop the story.`;
    } else if (guiltyIds.length > 0 && this.state.settings.drinkingRules) {
      rd.drinkCallout = `Guilty players sip! ${this._getPlayer(storyTargetId)?.name || 'Someone'} owes the story.`;
    } else if (guiltyIds.length === 0) {
      rd.drinkCallout = this.state.settings.drinkingRules
        ? 'All angels? Somebody’s lying — social sip!'
        : 'All angels? Yeah, we definitely believe you.';
    }

    this.state.phase = 'reveal';
    this.state.phaseEndsAt = this.now() + ROUND_DURATIONS.nhie_count + ROUND_DURATIONS.nhie_reveal;
    this.botTimers.clear();
    this._touch();
  }

  _resolveToD() {
    if (this.state.awardedThisRound) return;
    this.state.awardedThisRound = true;
    const rd = this.state.roundData;
    const hotSeat = this._getPlayer(rd.hotSeatId);

    // Award room bettors who predicted Truth vs Dare
    if (rd.choice) {
      Object.entries(rd.bets).forEach(([voterId, bet]) => {
        if (bet === rd.choice) {
          this._addScore(this._getPlayer(voterId), 100);
        }
      });
    }

    const verdicts = Object.values(rd.verdicts);
    const legendCount = verdicts.filter((v) => v === 'legend').length;
    const chickenCount = verdicts.filter((v) => v === 'chicken').length;
    // Tie or zero votes defaults to generous Legend
    const passed = legendCount >= chickenCount;

    rd.legendCount = legendCount;
    rd.chickenCount = chickenCount;
    rd.passed = passed;

    if (hotSeat) {
      if (passed) {
        this._addScore(hotSeat, 300);
        hotSeat.stats.daresCompleted = (hotSeat.stats.daresCompleted || 0) + 1;
        rd.drinkCallout = this.state.settings.drinkingRules
          ? `${hotSeat.name} is a certified Legend! Everyone else takes a sip.`
          : `${hotSeat.name} crushed it — certified Legend!`;
      } else {
        this._addScore(hotSeat, -100);
        rd.drinkCallout = this.state.settings.drinkingRules
          ? `${hotSeat.name} chickened out! Double penalty drink.`
          : `${hotSeat.name} chickened out! −100 penalty.`;
      }
    }

    rd.subPhase = 'reveal';
    this.state.phase = 'reveal';
    this.state.phaseEndsAt = this.now() + ROUND_DURATIONS.tod_reveal;
    this.botTimers.clear();
    this._touch();
  }

  _resolveFastCategories() {
    if (this.state.awardedThisRound) return;
    this.state.awardedThisRound = true;
    const rd = this.state.roundData;
    const holder = this._getPlayer(rd.holderId);
    const survivors = this._activePlayers().filter((p) => p.id !== rd.holderId);

    if (holder) {
      this._addScore(holder, -100);
      holder.stats.bombExplosions = (holder.stats.bombExplosions || 0) + 1;
    }
    survivors.forEach((p) => this._addScore(p, 100));

    rd.explodedOnId = rd.holderId;
    rd.survivorIds = survivors.map((p) => p.id);
    rd.bsCalled = false;
    rd.drinkCallout = holder
      ? this.state.settings.drinkingRules
        ? `BOOM! ${holder.name} held the bomb — take a penalty sip!`
        : `BOOM! ${holder.name} blew up (−100).`
      : 'BOOM!';

    this.state.phase = 'reveal';
    this.state.phaseEndsAt = this.now() + ROUND_DURATIONS.bomb_reveal;
    this.botTimers.clear();
    this._touch();
  }

  _computeSuperlatives() {
    const players = [...this.state.players];
    if (players.length === 0) return [];

    const pickTop = (statKey, fallbackIdx) => {
      const sorted = [...players].sort((a, b) => (b.stats[statKey] || 0) - (a.stats[statKey] || 0));
      if ((sorted[0]?.stats[statKey] || 0) > 0) return sorted[0];
      return players[fallbackIdx % players.length];
    };

    const defs = [
      {
        title: 'Public Menace',
        statKey: 'mostLikelyWins',
        desc: (p) => `Voted most likely ${p.stats.mostLikelyWins || 0}×`,
        accent: '#E63946'
      },
      {
        title: 'Zero Shame',
        statKey: 'guiltyCount',
        desc: (p) => `Confessed guilty ${p.stats.guiltyCount || 0}×`,
        accent: '#2EC4B6'
      },
      {
        title: 'Chaos Agent',
        statKey: 'contrarianCount',
        desc: (p) => `Minority hot take ${p.stats.contrarianCount || 0}×`,
        accent: '#FF6B35'
      },
      {
        title: 'Certified Daredevil',
        statKey: 'daresCompleted',
        desc: (p) => `Survived Hot Seat ${p.stats.daresCompleted || 0}×`,
        accent: '#FFB703'
      },
      {
        title: 'Quickest Tongue',
        statKey: 'bombPasses',
        desc: (p) => `Dodged the bomb ${p.stats.bombPasses || 0}×`,
        accent: '#B5E48C'
      }
    ];

    return defs.map((d, idx) => {
      const winner = pickTop(d.statKey, idx);
      return {
        title: d.title,
        accent: d.accent,
        playerId: winner.id,
        playerName: winner.name,
        avatarId: winner.avatarId,
        color: winner.color,
        blurb: d.desc(winner)
      };
    });
  }

  _enterFinale() {
    const podium = [...this.state.players].sort((a, b) => b.score - a.score);
    this.state.finale = {
      podium: podium.map((p, idx) => ({
        rank: idx + 1,
        id: p.id,
        name: p.name,
        avatarId: p.avatarId,
        color: p.color,
        score: p.score
      })),
      awards: this._computeSuperlatives()
    };
    this.state.phase = 'finale';
    this.state.phaseEndsAt = null;
    this.botTimers.clear();
    this._touch();
  }

  // Produce a safe, JSON-serializable state snapshot.
  // Masks secret votes during `playing` and hides exact bomb fuse duration so phones cannot cheat!
  getPublicState(forPlayerId = null) {
    const s = this.state;
    const mode = s.roundMode;
    const rd = s.roundData;
    const now = this.now();

    let publicRound = null;
    if (rd) {
      if (mode === 'most_likely') {
        publicRound = {
          prompt: rd.prompt,
          votedIds: Object.keys(rd.votes),
          myVote: forPlayerId ? rd.votes[forPlayerId] || null : null,
          ...(s.phase !== 'playing'
            ? {
                votes: { ...rd.votes },
                tally: rd.tally,
                winners: rd.winners,
                drinkCallout: rd.drinkCallout
              }
            : {})
        };
      } else if (mode === 'hot_takes') {
        publicRound = {
          prompt: rd.prompt,
          votedIds: Object.keys(rd.votes),
          myVote: forPlayerId ? rd.votes[forPlayerId] || null : null,
          myQuip: forPlayerId ? rd.submittedQuips[forPlayerId] || '' : '',
          ...(s.phase !== 'playing'
            ? {
                agreeIds: rd.agreeIds,
                bsIds: rd.bsIds,
                loneWolfId: rd.loneWolfId,
                minorityIds: rd.minorityIds,
                quips: rd.quips.map((q) => ({ text: q.text })), // Strictly anonymous!
                drinkCallout: rd.drinkCallout
              }
            : {})
        };
      } else if (mode === 'never_have_i_ever') {
        const isExposed = s.phase !== 'playing' && rd.revealStage === 'exposed';
        publicRound = {
          prompt: rd.prompt,
          votedIds: Object.keys(rd.votes),
          myVote: forPlayerId ? rd.votes[forPlayerId] || null : null,
          revealStage: rd.revealStage,
          ...(s.phase !== 'playing'
            ? {
                guiltyCount: rd.guiltyIds.length,
                angelCount: rd.angelIds.length
              }
            : {}),
          ...(isExposed
            ? {
                guiltyIds: rd.guiltyIds,
                angelIds: rd.angelIds,
                loneGuiltyId: rd.loneGuiltyId,
                storyTargetId: rd.storyTargetId,
                drinkCallout: rd.drinkCallout
              }
            : {})
        };
      } else if (mode === 'truth_or_dare') {
        publicRound = {
          subPhase: rd.subPhase,
          hotSeatId: rd.hotSeatId,
          otherName: rd.otherName,
          choice: rd.choice,
          autoPicked: rd.autoPicked,
          prompt: rd.prompt,
          betIds: Object.keys(rd.bets),
          myBet: forPlayerId ? rd.bets[forPlayerId] || null : null,
          verdictIds: Object.keys(rd.verdicts),
          myVerdict: forPlayerId ? rd.verdicts[forPlayerId] || null : null,
          ...(s.phase !== 'playing'
            ? {
                bets: { ...rd.bets },
                legendCount: rd.legendCount,
                chickenCount: rd.chickenCount,
                passed: rd.passed,
                drinkCallout: rd.drinkCallout
              }
            : {})
        };
      } else if (mode === 'fast_categories') {
        // Never expose fuseEndsAt or exact remaining seconds so players can't game the bomb!
        const elapsed = rd.fuseStartedAt ? Math.max(0, now - rd.fuseStartedAt) : 0;
        const progressRatio = rd.fuseDurationMs ? Math.min(1, elapsed / rd.fuseDurationMs) : 0;
        const urgency =
          progressRatio < 0.35 ? 'calm' : progressRatio < 0.7 ? 'warm' : 'critical';

        publicRound = {
          category: rd.category,
          holderId: rd.holderId,
          lastHolderId: rd.lastHolderId,
          passCount: rd.passCount,
          bsVoterIds: Object.keys(rd.bsVotes),
          bsThreshold: rd.bsThreshold,
          bsCalled: rd.bsCalled,
          urgency,
          passHistory: rd.passHistory.slice(-4),
          ...(s.phase !== 'playing'
            ? {
                explodedOnId: rd.explodedOnId,
                survivorIds: rd.survivorIds,
                drinkCallout: rd.drinkCallout
              }
            : {})
        };
      }
    }

    return {
      roomCode: s.roomCode,
      phase: s.phase,
      settings: {
        totalRounds: s.settings.totalRounds,
        drinkingRules: s.settings.drinkingRules,
        enabledModes: [...s.settings.enabledModes]
      },
      players: s.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatarId: p.avatarId,
        color: p.color,
        score: p.score,
        lastDelta: p.lastDelta,
        isVip: p.isVip,
        isBot: p.isBot,
        connected: p.connected,
        streak: p.streak
      })),
      roundIndex: s.roundIndex,
      roundMode: s.roundMode,
      modeMeta: mode ? MODE_META[mode] : null,
      roundData: publicRound,
      phaseEndsAt: s.phaseEndsAt,
      serverNow: now,
      reactions: s.reactions.slice(-16),
      finale: s.finale,
      version: s.version
    };
  }
}
