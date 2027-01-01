import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GameEngine, ROUND_DURATIONS } from '../src/engine/gameEngine.js';

function createClock(start = 100000) {
  let t = start;
  return {
    now: () => t,
    advance: (ms) => {
      t += ms;
      return t;
    }
  };
}

function deterministicRng() {
  let seed = 42;
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

describe('GameEngine — Lobby, VIP & Reconnect', () => {
  it('assigns VIP to first human, fails over on disconnect, and preserves score on reconnect', () => {
    const engine = new GameEngine('ROOM');
    engine.joinPlayer({ id: 'p1', name: 'Alex', avatarId: 'martini' });
    engine.joinPlayer({ id: 'p2', name: 'Sam', avatarId: 'crown' });
    engine.addBot();

    assert.equal(engine.state.players[0].isVip, true);
    assert.equal(engine.state.players[1].isVip, false);

    // Simulate disconnect of p1 -> p2 becomes VIP
    engine.disconnectPlayer('p1');
    assert.equal(engine.state.players[0].connected, false);
    assert.equal(engine.state.players[1].isVip, true);

    // Give p1 points and reconnect
    engine.state.players[0].score = 450;
    const res = engine.joinPlayer({ id: 'p1', name: 'Alex' });
    assert.equal(res.reconnected, true);
    assert.equal(engine.state.players[0].connected, true);
    assert.equal(engine.state.players[0].score, 450);
  });

  it('prevents starting with fewer than 2 players and allows disabling modes down to 1', () => {
    const engine = new GameEngine('TEST');
    engine.joinPlayer({ id: 'p1', name: 'Solo' });
    assert.equal(engine.startGame().ok, false);

    assert.equal(engine.toggleMode('hot_takes'), true);
    assert.equal(engine.toggleMode('never_have_i_ever'), true);
    assert.equal(engine.toggleMode('truth_or_dare'), true);
    assert.equal(engine.toggleMode('fast_categories'), true);
    // Cannot disable the very last remaining mode
    assert.equal(engine.toggleMode('most_likely'), false);
    assert.deepEqual(engine.state.settings.enabledModes, ['most_likely']);
  });
});

describe('GameEngine — Mode 1: Most Likely To', () => {
  it('scores consensus winners (+200 target, +150 voter) and handles ties', () => {
    const clock = createClock();
    const engine = new GameEngine('MLT1', { now: clock.now, rng: deterministicRng() });
    engine.updateSettings({ enabledModes: ['most_likely'] });
    engine.joinPlayer({ id: 'a', name: 'A' });
    engine.joinPlayer({ id: 'b', name: 'B' });
    engine.joinPlayer({ id: 'c', name: 'C' });

    engine.startGame();
    clock.advance(ROUND_DURATIONS.intro + 10);
    engine.tick();
    assert.equal(engine.state.phase, 'playing');

    // Secret votes stay hidden during playing
    engine.submitVote('a', { targetId: 'b' });
    engine.submitVote('c', { targetId: 'b' });
    const midPublic = engine.getPublicState('a');
    assert.equal(midPublic.roundData.myVote, 'b');
    assert.equal(midPublic.roundData.tally, undefined);

    engine.submitVote('b', { targetId: 'b' }); // auto-resolves
    assert.equal(engine.state.phase, 'reveal');
    assert.deepEqual(engine.state.roundData.winners, ['b']);
    assert.equal(engine.state.players.find((p) => p.id === 'b').score, 350); // +200 win +150 voted winner
    assert.equal(engine.state.players.find((p) => p.id === 'a').score, 150);
    assert.equal(engine.state.players.find((p) => p.id === 'c').score, 150);
  });

  it('awards both tied targets equally', () => {
    const clock = createClock();
    const engine = new GameEngine('MLT2', { now: clock.now, rng: deterministicRng() });
    engine.updateSettings({ enabledModes: ['most_likely'] });
    engine.joinPlayer({ id: 'a', name: 'A' });
    engine.joinPlayer({ id: 'b', name: 'B' });
    engine.startGame();
    clock.advance(ROUND_DURATIONS.intro + 10);
    engine.tick();

    engine.submitVote('a', { targetId: 'b' });
    engine.submitVote('b', { targetId: 'a' });
    assert.equal(engine.state.phase, 'reveal');
    assert.equal(engine.state.roundData.winners.length, 2);
    assert.equal(engine.state.players.find((p) => p.id === 'a').score, 350);
    assert.equal(engine.state.players.find((p) => p.id === 'b').score, 350);
  });
});

describe('GameEngine — Mode 2: Hot Takes', () => {
  it('scores majority (+150), Lone Wolf bonus (+250), and strips author from quips', () => {
    const clock = createClock();
    const engine = new GameEngine('HOT1', { now: clock.now, rng: deterministicRng() });
    engine.updateSettings({ enabledModes: ['hot_takes'] });
    engine.joinPlayer({ id: 'a', name: 'A' });
    engine.joinPlayer({ id: 'b', name: 'B' });
    engine.joinPlayer({ id: 'c', name: 'C' });
    engine.startGame();
    clock.advance(ROUND_DURATIONS.intro + 10);
    engine.tick();

    engine.submitHotTake('a', { side: 'agree', quip: 'Facts only.' });
    engine.submitHotTake('b', { side: 'agree', quip: '' });
    engine.submitHotTake('c', { side: 'bs', quip: 'Pure delusion.' });

    assert.equal(engine.state.phase, 'reveal');
    assert.equal(engine.state.roundData.loneWolfId, 'c');
    assert.equal(engine.state.players.find((p) => p.id === 'a').score, 150);
    assert.equal(engine.state.players.find((p) => p.id === 'b').score, 150);
    assert.equal(engine.state.players.find((p) => p.id === 'c').score, 250);

    const pub = engine.getPublicState('a');
    assert.equal(pub.roundData.quips.length, 2);
    assert.equal(pub.roundData.quips[0].playerId, undefined);
  });
});

describe('GameEngine — Mode 3: Never Have I Ever', () => {
  it('transitions from count-only stage to exposed and awards lone guilty +250', () => {
    const clock = createClock();
    const engine = new GameEngine('NHIE', { now: clock.now, rng: deterministicRng() });
    engine.updateSettings({ enabledModes: ['never_have_i_ever'] });
    engine.joinPlayer({ id: 'a', name: 'A' });
    engine.joinPlayer({ id: 'b', name: 'B' });
    engine.joinPlayer({ id: 'c', name: 'C' });
    engine.startGame();
    clock.advance(ROUND_DURATIONS.intro + 10);
    engine.tick();

    engine.submitNHIE('a', { choice: 'guilty' });
    engine.submitNHIE('b', { choice: 'angel' });
    engine.submitNHIE('c', { choice: 'angel' });

    assert.equal(engine.state.phase, 'reveal');
    assert.equal(engine.state.roundData.revealStage, 'count');
    const countPub = engine.getPublicState('b');
    assert.equal(countPub.roundData.guiltyCount, 1);
    assert.equal(countPub.roundData.guiltyIds, undefined);

    clock.advance(ROUND_DURATIONS.nhie_count + 50);
    engine.tick();
    assert.equal(engine.state.roundData.revealStage, 'exposed');
    const expPub = engine.getPublicState('b');
    assert.deepEqual(expPub.roundData.guiltyIds, ['a']);
    assert.equal(engine.state.players.find((p) => p.id === 'a').score, 250);
    assert.equal(engine.state.roundData.storyTargetId, 'a');
  });
});

describe('GameEngine — Mode 4: Truth or Dare', () => {
  it('auto-picks dare on timeout, pays bets (+100), and scores legend (+300) vs chicken (-100)', () => {
    const clock = createClock();
    const engine = new GameEngine('TOD1', { now: clock.now, rng: deterministicRng() });
    engine.updateSettings({ enabledModes: ['truth_or_dare'] });
    engine.joinPlayer({ id: 'a', name: 'A' });
    engine.joinPlayer({ id: 'b', name: 'B' });
    engine.joinPlayer({ id: 'c', name: 'C' });
    engine.startGame();
    clock.advance(ROUND_DURATIONS.intro + 10);
    engine.tick();

    const hotId = engine.state.roundData.hotSeatId;
    const others = ['a', 'b', 'c'].filter((id) => id !== hotId);

    engine.submitToDBet(others[0], 'dare');
    engine.submitToDBet(others[1], 'truth');

    // Timeout auto-picks dare
    clock.advance(ROUND_DURATIONS.tod_choose + 20);
    engine.tick();
    assert.equal(engine.state.roundData.subPhase, 'perform');
    assert.equal(engine.state.roundData.choice, 'dare');
    assert.equal(engine.state.roundData.autoPicked, true);
    assert.equal(engine.state.roundData.prompt.includes('{other}'), false);

    // Crowd votes Legend
    engine.submitToDVerdict(others[0], 'legend');
    engine.submitToDVerdict(others[1], 'legend');
    assert.equal(engine.state.phase, 'reveal');
    assert.equal(engine.state.roundData.passed, true);
    assert.equal(engine.state.players.find((p) => p.id === hotId).score, 300);
    assert.equal(engine.state.players.find((p) => p.id === others[0]).score, 100);
    assert.equal(engine.state.players.find((p) => p.id === others[1]).score, 0);
  });

  it('penalizes hot seat (-100) when room votes chicken', () => {
    const clock = createClock();
    const engine = new GameEngine('TOD2', { now: clock.now, rng: deterministicRng() });
    engine.updateSettings({ enabledModes: ['truth_or_dare'] });
    engine.joinPlayer({ id: 'a', name: 'A' });
    engine.joinPlayer({ id: 'b', name: 'B' });
    engine.joinPlayer({ id: 'c', name: 'C' });
    engine.startGame();
    clock.advance(ROUND_DURATIONS.intro + 10);
    engine.tick();

    const hotId = engine.state.roundData.hotSeatId;
    const others = ['a', 'b', 'c'].filter((id) => id !== hotId);
    engine.submitToDChoice(hotId, 'truth');
    engine.submitToDVerdict(others[0], 'chicken');
    engine.submitToDVerdict(others[1], 'chicken');
    assert.equal(engine.state.roundData.passed, false);
    assert.equal(engine.state.players.find((p) => p.id === hotId).score, -100);
  });
});

describe('GameEngine — Mode 5: Fast Categories (Pass-the-Bomb)', () => {
  it('hides fuse timing, awards +75 passes, enforces BS veto, and explodes on fuse end', () => {
    const clock = createClock();
    const engine = new GameEngine('BOMB', { now: clock.now, rng: deterministicRng() });
    engine.updateSettings({ enabledModes: ['fast_categories'] });
    engine.joinPlayer({ id: 'a', name: 'A' });
    engine.joinPlayer({ id: 'b', name: 'B' });
    engine.joinPlayer({ id: 'c', name: 'C' });
    engine.startGame();
    clock.advance(ROUND_DURATIONS.intro + 10);
    engine.tick();

    const pub = engine.getPublicState('a');
    assert.equal(pub.roundData.fuseEndsAt, undefined);
    assert.equal(pub.phaseEndsAt, null);

    const h1 = engine.state.roundData.holderId;
    const pass1 = engine.passBomb(h1);
    assert.equal(pass1.ok, true);
    assert.equal(engine.state.players.find((p) => p.id === h1).score, 75);

    const h2 = engine.state.roundData.holderId;
    const others = ['a', 'b', 'c'].filter((id) => id !== h2);
    // Threshold for 3 players is ceil((3-1)/2) = 1
    engine.callBombBs(others[0]);
    assert.equal(engine.state.roundData.bsCalled, true);

    // Passing is blocked while BS is active
    assert.equal(engine.passBomb(h2).ok, false);
    // Clearing lets pass resume
    engine.clearBombBs(h2);
    assert.equal(engine.state.roundData.bsCalled, false);

    // Explode fuse
    clock.advance(40000);
    engine.tick();
    assert.equal(engine.state.phase, 'reveal');
    assert.equal(engine.state.roundData.explodedOnId, h2);
    assert.equal(engine.state.players.find((p) => p.id === h2).score, -100);
  });
});

describe('GameEngine — Deck Non-Repetition & Finale Awards', () => {
  it('completes configured rounds into Finale podium + 5 superlative awards', () => {
    const clock = createClock();
    const engine = new GameEngine('FIN1', { now: clock.now, rng: deterministicRng() });
    engine.updateSettings({ totalRounds: 5 });
    engine.joinPlayer({ id: 'a', name: 'Alex' });
    engine.joinPlayer({ id: 'b', name: 'Sam' });
    engine.addBot();
    engine.startGame();

    for (let i = 0; i < 5; i++) {
      engine.advance(); // intro -> playing
      engine.advance(); // playing -> (tod perform OR reveal)
      if (engine.state.phase === 'playing') engine.advance(); // tod perform -> reveal
      engine.advance(); // reveal -> (nhie exposed OR leaderboard)
      if (engine.state.phase === 'reveal') engine.advance(); // nhie exposed -> leaderboard
      engine.advance(); // leaderboard -> next round / finale
    }

    assert.equal(engine.state.phase, 'finale');
    assert.equal(engine.state.finale.podium.length, 3);
    assert.equal(engine.state.finale.awards.length, 5);
    assert.equal(engine.state.finale.podium[0].rank, 1);
  });
});
