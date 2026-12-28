import assert from 'node:assert/strict';
import test from 'node:test';

import { createAccountSessionManager } from './account-session.ts';
import { createAccountDeletionClient } from './account-delete.ts';
import { fetchWithTimeout } from '../../../infrastructure/network/fetch-json-with-timeout.ts';
import { SYNC_CONSENT_TEXT_VERSION } from '../domain/sync-consent.ts';

const identity = { userId: 'user-a', provider: 'apple', email: 'ada@example.com', providers: ['apple'], accessToken: 'token' };

const given = { answer: 'given', textVersion: '2026-10-04', answeredAt: '2026-10-03T00:00:00.000Z' };

function setup(over = {}) {
  const calls = [];
  let current = over.current ?? null;
  let records = over.records ?? [given];
  // The rows waiting on the phone; the fake counts them the way a pass would.
  const phone = { waiting: 0 };
  const auth = {
    currentSession: async () => current,
    signIn: async (provider) => { calls.push(['signIn', provider]); current = { ...identity, provider }; return current; },
    signOut: async () => { calls.push(['signOut']); current = null; },
    // The auth service hands out a new object on every refresh.
    refreshSession: async () => { calls.push(['refresh']); return current && { ...current }; },
    addProvider: async (provider) => { calls.push(['addProvider', provider]); current = { ...current, providers: [...current.providers, provider] }; return current; },
    reauthorizeDeletion: async () => ({ provider: 'apple', accessToken: 'fresh', appleAuthorizationCode: 'code' }),
    appleCredentialState: async () => 'authorized',
    hasAccessToken: async () => true,
    ...over.auth,
  };
  const consentState = () => (records.at(-1)?.answer ?? 'none');
  const sync = {
    // A phone that has run a pass with the account before; a launch test of a phone new to it says so.
    hasLinked: async () => true,
    pendingChanges: async () => phone.waiting,
    run: async (userId) => {
      calls.push(['sync', userId]);
      const records = consentState() === 'given';
      return { pendingChanges: 0, closetPieces: records ? 2 : 0, historyDays: records ? 3 : 0, syncConsent: consentState(), firstLink: over.firstLink ?? null };
    },
    ...over.sync,
  };
  const consent = {
    records: async (userId) => { calls.push(['readConsent', userId]); return records; },
    give: async (userId, answer) => { calls.push(['give', userId, answer]); records = [...records, { answer: 'given', ...answer }]; },
    withdraw: async (answer) => { calls.push(['withdraw', answer]); records = [...records, { answer: 'withdrawn', ...answer }]; },
    ...over.consent,
  };
  const deletion = { deleteAccount: async (request) => { calls.push(['delete', request]); return { kind: 'deleted', appleUnrevoked: false }; }, ...over.deletion };
  // The device-local marker of a consent question left open; the fake keeps it in `question.open`.
  const question = over.question ?? { open: false };
  const consentQuestion = over.consentQuestion ?? { wasOpen: async () => question.open, setOpen: async (open) => { question.open = open; } };
  // The device-local mark of the account this phone holds an Apple credential for; the fake keeps it in `apple.userId`.
  const apple = { userId: over.appleUser ?? null };
  const appleMark = { userId: async () => apple.userId, set: async (userId) => { apple.userId = userId; } };
  const manager = createAccountSessionManager({ auth, sync, deletion, consent, consentQuestion, appleMark, now: () => new Date('2026-10-03T01:00:00Z') });
  return { manager, calls, question, apple, phone };
}

/** A promise the test settles by hand, to hold a port call open. */
function held() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('sign-in owns the screen state; an answer given on another phone skips the sheet and syncs', async () => {
  const { manager, calls } = setup();
  manager.openSignIn('profile');
  await manager.signIn('apple');
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
  assert.deepEqual(manager.getSnapshot().result, { kind: 'signedIn', provider: 'apple', email: identity.email, pieces: 2, days: 3, added: 'records' });
  assert.deepEqual(calls, [['signIn', 'apple'], ['readConsent', 'user-a'], ['sync', 'user-a']]);
  assert.equal(manager.getSnapshot().consent.prompt, null);
});

test('a definitive end of the session at foreground signs out without deleting phone data and says so in Settings', async () => {
  const { manager, calls } = setup({ current: identity, auth: { refreshSession: async () => null } });
  await manager.start();
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
  await manager.foreground();
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
  assert.equal(manager.getSnapshot().cardDismissed, true);
  assert.deepEqual(calls, [['sync', 'user-a'], ['signOut']]);
});

test('when the service ends the session, the open welcome and its email are forgotten', async () => {
  const { manager } = setup({ auth: { refreshSession: async () => null } });
  manager.openSignIn('settings');
  await manager.signIn('apple');
  assert.equal(manager.getSnapshot().result.email, identity.email);
  await manager.foreground();
  assert.equal(manager.getSnapshot().sheet, null);
  assert.equal(manager.getSnapshot().result, null);
});

test('a foreground that cannot reach the auth service keeps the session signed in', async () => {
  const { manager, calls } = setup({ current: identity, auth: { refreshSession: async () => { calls.push(['refresh']); throw new Error('offline'); } } });
  await manager.start();
  await manager.foreground();
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
  assert.equal(calls.some(([name]) => name === 'signOut'), false);
});

test('a launch is still restoring until the session read confirms nobody is signed in', async () => {
  const read = held();
  const { manager } = setup({ auth: { currentSession: () => read.promise } });
  const starting = manager.start();
  assert.equal(manager.getSnapshot().session.restoring, true);
  read.resolve(null);
  await starting;
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: null });
});

test('an unreadable session releases waiting routes and retries at the next foreground without signing out', async () => {
  let reads = 0;
  const { manager, calls } = setup({ auth: { currentSession: async () => {
    reads += 1;
    if (reads === 1) throw new Error('unreadable');
    return identity;
  } } });
  await manager.start();
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: null });
  await manager.foreground();
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
  assert.equal(calls.some(([name]) => name === 'signOut'), false);
});

for (const [sheet, records] of [['welcome', [given]], ['consent question', []]]) {
  test(`after an unreadable launch and a successful sign-in, an ended session clears the ${sheet}`, async () => {
    let reads = 0;
    const read = async () => {
      if (++reads === 1) throw new Error('unreadable');
      return null;
    };
    const { manager, question } = setup({ records, auth: { currentSession: read, refreshSession: read } });
    await manager.start();
    manager.openSignIn('settings');
    await manager.signIn('apple');
    if (sheet === 'welcome') assert.equal(manager.getSnapshot().result.email, identity.email);
    else assert.equal(manager.getSnapshot().consent.prompt, 'signIn');

    await manager.foreground();
    const snapshot = manager.getSnapshot();
    assert.equal(snapshot.result, null);
    assert.equal(snapshot.consent.prompt, null);
    assert.equal(snapshot.sheet, null);
    assert.equal(question.open, false);
    assert.deepEqual(snapshot.session, { kind: 'signedOut', notice: 'signedOut' });
  });
}

test('sign-out attempts sync, then clears local session even when sync fails', async () => {
  const { manager, calls } = setup({ current: identity, sync: { run: async () => { throw new Error('offline'); } } });
  await manager.start();
  await manager.signOut();
  assert.equal(manager.getSnapshot().session.kind, 'signedOut');
  assert.deepEqual(calls, [['signOut']]);
});

test('a failed deletion keeps the session and shows no result', async () => {
  const { manager } = setup({ current: identity, deletion: { deleteAccount: async () => ({ kind: 'failed', code: 'unavailable' }) } });
  await manager.start();
  await manager.deleteAccount();
  const snapshot = manager.getSnapshot();
  assert.equal(snapshot.deletion, 'failed');
  assert.equal(snapshot.session.kind, 'signedIn');
  assert.equal(snapshot.result, null);
});

test('cancelling Apple or Face ID before a deletion deletes nothing and changes nothing', async () => {
  const { manager, calls } = setup({ current: identity, auth: { reauthorizeDeletion: async () => null } });
  await manager.start();
  await manager.deleteAccount();
  const snapshot = manager.getSnapshot();
  assert.equal(calls.some(([name]) => name === 'delete'), false);
  assert.equal(snapshot.deletion, 'idle');
  assert.equal(snapshot.session.kind, 'signedIn');
  assert.equal(snapshot.result, null);
});

test('a reauthorization that fails deletes nothing and says so', async () => {
  const { manager, calls } = setup({ current: identity, auth: { reauthorizeDeletion: async () => { throw new Error('offline'); } } });
  await manager.start();
  await manager.deleteAccount();
  assert.equal(calls.some(([name]) => name === 'delete'), false);
  assert.equal(manager.getSnapshot().deletion, 'failed');
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
});

test('offline deletion never asks for reauthorization or calls the deletion client', async () => {
  let attempted = 0;
  const { manager } = setup({ current: identity,
    auth: { reauthorizeDeletion: async () => { attempted += 1; return null; } },
    deletion: { deleteAccount: async () => { attempted += 1; return { kind: 'deleted', appleUnrevoked: false }; } },
  });
  await manager.start();
  manager.setOnline(false);
  await manager.deleteAccount();
  assert.equal(attempted, 0);
  assert.equal(manager.getSnapshot().deletion, 'idle');
});

test('a sign-in tapped offline contacts no provider and leaves the sign-in state idle', async () => {
  const { manager, calls } = setup();
  manager.setOnline(false);
  manager.openSignIn('profile');
  await manager.signIn('apple');
  assert.deepEqual(manager.getSnapshot().signIn, { kind: 'idle' });
  assert.deepEqual(calls.filter(([name]) => name === 'signIn'), []);
  manager.setOnline(true);
  assert.deepEqual(manager.getSnapshot().signIn, { kind: 'idle' });
});

test('closing the sign-in sheet cancels its pending result', async () => {
  let finish;
  const { manager, calls } = setup({ auth: { signIn: async () => new Promise((resolve) => { finish = resolve; }) } });
  manager.openSignIn('profile');
  const pending = manager.signIn('apple');
  manager.closeSheet();
  finish(identity);
  await pending;
  assert.equal(manager.getSnapshot().sheet, null);
  assert.equal(manager.getSnapshot().result, null);
  assert.equal(manager.getSnapshot().session.kind, 'signedOut');
  assert.deepEqual(calls, [['signOut']]);
});

const answerAt = { textVersion: SYNC_CONSENT_TEXT_VERSION, answeredAt: '2026-10-03T01:00:00.000Z' };

test('without an answer the consent sheet opens after sign-in and nothing syncs until it closes', async () => {
  const { manager, calls } = setup({ records: [] });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  const snapshot = manager.getSnapshot();
  assert.deepEqual(snapshot.consent, { prompt: 'signIn', status: 'idle' });
  assert.equal(snapshot.session.kind, 'signedIn');
  assert.equal(snapshot.session.syncConsent, 'none');
  assert.equal(snapshot.result, null);
  assert.equal(calls.some(([name]) => name === 'sync'), false);
});

test('continuing unticked declines: no record, sign-in completes and only name and gender sync', async () => {
  const { manager, calls } = setup({ records: [] });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  await manager.answerConsent(false);
  assert.equal(calls.some(([name]) => name === 'give'), false);
  assert.deepEqual(calls.at(-1), ['sync', 'user-a']);
  assert.equal(manager.getSnapshot().consent.prompt, null);
  assert.deepEqual(manager.getSnapshot().result, { kind: 'signedIn', provider: 'apple', email: identity.email, pieces: 0, days: 0, added: 'profile' });
  assert.equal(manager.getSnapshot().session.syncConsent, 'none');
});

test('ticked records given with the text version and time, then the first link runs with it', async () => {
  const { manager, calls } = setup({ records: [] });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  await manager.answerConsent(true);
  const give = calls.findIndex(([name]) => name === 'give');
  assert.deepEqual(calls[give], ['give', 'user-a', answerAt]);
  assert.deepEqual(calls[give + 1], ['sync', 'user-a']);
  assert.equal(manager.getSnapshot().session.syncConsent, 'given');
  assert.equal(manager.getSnapshot().result.added, 'records');
});

test('a consent that cannot be recorded keeps the sheet open with an error and syncs nothing', async () => {
  const { manager, calls } = setup({ records: [], consent: { give: async () => { throw new Error('offline'); } } });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  await manager.answerConsent(true);
  assert.deepEqual(manager.getSnapshot().consent, { prompt: 'signIn', status: 'failed' });
  assert.equal(calls.some(([name]) => name === 'sync'), false);
  await manager.answerConsent(false);
  assert.equal(manager.getSnapshot().consent.prompt, null);
  assert.deepEqual(calls.at(-1), ['sync', 'user-a']);
});

test('closing the sheet over the consent question declines, completes sign-in and brings the sheet back with that result', async () => {
  const { manager, calls } = setup({ records: [] });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  manager.closeSheet();
  assert.equal(manager.getSnapshot().sheet, null);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
  assert.equal(calls.some(([name]) => name === 'give'), false);
  assert.deepEqual(calls.at(-1), ['sync', 'user-a']);
  assert.equal(manager.getSnapshot().sheet, 'profile');
  assert.deepEqual(manager.getSnapshot().result, { kind: 'signedIn', provider: 'apple', email: identity.email, pieces: 0, days: 0, added: 'profile' });
});

test('closing the sheet after a consent that could not be saved says the records do not sync', async () => {
  const { manager, calls } = setup({ records: [], consent: { give: async () => { throw new Error('offline'); } } });
  manager.openSignIn('detail');
  await manager.signIn('apple');
  await manager.answerConsent(true);
  assert.deepEqual(manager.getSnapshot().consent, { prompt: 'signIn', status: 'failed' });
  manager.closeSheet();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(manager.getSnapshot().sheet, 'detail');
  assert.equal(manager.getSnapshot().result.added, 'profile');
  assert.equal(manager.getSnapshot().session.syncConsent, 'none');
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a']]);
});

test('while the consent question is open nothing syncs, and a foreground keeps the answer shown', async () => {
  const { manager, calls } = setup({ records: [] });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  await manager.foreground();
  await manager.localWrite();
  manager.syncNow();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.some(([name]) => name === 'sync'), false);
  assert.equal(manager.getSnapshot().session.syncConsent, 'none');
  assert.deepEqual(manager.getSnapshot().consent, { prompt: 'signIn', status: 'idle' });
  await manager.answerConsent(false);
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a']]);
});

test('a launch after the app closed over the consent question asks it again app-wide before any pass', async () => {
  const { manager, calls, question } = setup({ current: identity, records: [], sync: { hasLinked: async () => false }, question: { open: true } });
  await manager.start();
  const snapshot = manager.getSnapshot();
  assert.equal(snapshot.session.kind, 'signedIn');
  assert.equal(snapshot.session.syncConsent, 'none');
  assert.equal(snapshot.sheet, 'app');
  assert.deepEqual(snapshot.consent, { prompt: 'signIn', status: 'idle' });
  await manager.foreground();
  await manager.localWrite();
  assert.equal(calls.some(([name]) => name === 'sync'), false);
  await manager.answerConsent(true);
  assert.deepEqual(calls.filter(([name]) => name === 'give' || name === 'sync').map(([name]) => name), ['give', 'sync']);
  assert.equal(manager.getSnapshot().sheet, 'app');
  assert.equal(manager.getSnapshot().result.added, 'records');
  assert.equal(question.open, false);
});

test('a launch whose consent answer cannot be read, on a phone new to the account, asks before any pass', async () => {
  const { manager, calls } = setup({ current: identity, sync: { hasLinked: async () => false }, question: { open: true },
    consent: { records: async () => { throw new Error('offline'); } } });
  await manager.start();
  assert.deepEqual(manager.getSnapshot().consent, { prompt: 'signIn', status: 'idle' });
  assert.equal(calls.some(([name]) => name === 'sync'), false);
});

test('a launch asks nothing when no question was left open, the account holds an answer or this phone has linked to it', async () => {
  for (const [records, linked, open] of [[[], false, false], [[given], false, true], [[], true, true]]) {
    const { manager, calls, question } = setup({ current: identity, records, sync: { hasLinked: async () => linked }, question: { open } });
    await manager.start();
    assert.equal(manager.getSnapshot().consent.prompt, null);
    assert.equal(manager.getSnapshot().sheet, null);
    assert.deepEqual(calls.at(-1), ['sync', 'user-a']);
    // A marker the account or the link has settled is cleared.
    assert.equal(question.open, false);
  }
});

test('while a restored session checks for a question left open, a local write runs no pass', async () => {
  const read = held();
  const { manager, calls } = setup({ current: identity, sync: { hasLinked: async () => false }, question: { open: true },
    consent: { records: async () => read.promise } });
  const starting = manager.start();
  await settle();
  // The consent read is slow; a write lands meanwhile.
  await manager.localWrite();
  manager.syncNow();
  await settle();
  assert.equal(calls.some(([name]) => name === 'sync'), false);
  read.resolve([]);
  await starting;
  assert.deepEqual(manager.getSnapshot().consent, { prompt: 'signIn', status: 'idle' });
  assert.equal(calls.some(([name]) => name === 'sync'), false);
});

test('while a restored session checks for a question left open, a pass waits, and runs once the question is not asked', async () => {
  const read = held();
  const { manager, calls } = setup({ current: identity, sync: { hasLinked: async () => false }, question: { open: true },
    consent: { records: async () => read.promise } });
  const starting = manager.start();
  await settle();
  await manager.localWrite();
  assert.equal(calls.some(([name]) => name === 'sync'), false);
  read.resolve([given]);
  await starting;
  assert.equal(manager.getSnapshot().consent.prompt, null);
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a']]);
});

test('the sign-in question is marked open on this phone until it is answered either way', async () => {
  for (const answer of [true, false]) {
    const { manager, question } = setup({ records: [] });
    manager.openSignIn('profile');
    await manager.signIn('apple');
    assert.equal(question.open, true);
    await manager.answerConsent(answer);
    assert.equal(question.open, false);
  }
  const { manager, question } = setup({ records: [] });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  manager.closeSheet();
  await settle();
  assert.equal(question.open, false);
});

test('a sheet closed while the question is being marked declines it, so nothing stays stuck', async () => {
  const question = { open: false };
  // A mark that takes 50 ms to write; the sheet closes 20 ms into the sign-in.
  const consentQuestion = { wasOpen: async () => question.open,
    setOpen: (open) => new Promise((resolve) => setTimeout(() => { question.open = open; resolve(); }, 50)) };
  const { manager, calls } = setup({ records: [], question, consentQuestion });
  manager.openSignIn('profile');
  const signingIn = manager.signIn('apple');
  await new Promise((resolve) => setTimeout(resolve, 20));
  manager.closeSheet();
  await signingIn;
  await new Promise((resolve) => setTimeout(resolve, 150));
  const snapshot = manager.getSnapshot();
  assert.equal(snapshot.consent.prompt, null);
  assert.equal(question.open, false);
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a']]);
  assert.equal(snapshot.sheet, 'profile');
  assert.equal(snapshot.result.added, 'profile');
  manager.syncNow();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.filter(([name]) => name === 'sync').length, 2);
});

test('a foreground that finds the session gone clears a question left open', async () => {
  const { manager, question } = setup({ records: [], auth: { refreshSession: async () => null } });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  assert.equal(question.open, true);
  await manager.foreground();
  assert.equal(manager.getSnapshot().session.kind, 'signedOut');
  assert.equal(question.open, false);
});

test('a declined question is not asked again at a foreground, online or offline, while the first link has not run', async () => {
  for (const online of [true, false]) {
    const { manager, calls } = setup({ records: [], sync: { hasLinked: async () => false,
      run: async (userId) => { calls.push(['sync', userId]); throw new Error('offline'); } } });
    manager.openSignIn('profile');
    await manager.signIn('apple');
    manager.setOnline(online);
    await manager.answerConsent(false);
    manager.closeSheet();
    await manager.foreground();
    assert.equal(manager.getSnapshot().consent.prompt, null);
    assert.equal(manager.getSnapshot().sheet, null);
  }
});

test('a question open when the app was killed is asked at the next launch', async () => {
  const question = { open: false };
  const first = setup({ records: [], question });
  first.manager.openSignIn('profile');
  await first.manager.signIn('apple');
  assert.equal(question.open, true);
  // The app is killed here; the next launch restores the stored session.
  const next = setup({ current: identity, records: [], sync: { hasLinked: async () => false }, question });
  await next.manager.start();
  assert.deepEqual(next.manager.getSnapshot().consent, { prompt: 'signIn', status: 'idle' });
  assert.equal(next.manager.getSnapshot().sheet, 'app');
  assert.equal(next.calls.some(([name]) => name === 'sync'), false);
});

test('a foreground for the same account keeps its consent answer and counts on screen while it syncs', async () => {
  let runs = 0;
  const { manager } = setup({ current: identity, sync: { run: async () => {
    runs += 1;
    if (runs > 1) return new Promise(() => {}); // the foreground pass is still running
    return { pendingChanges: 0, closetPieces: 2, historyDays: 3, syncConsent: 'given', firstLink: null };
  } } });
  await manager.start();
  void manager.foreground();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runs, 2);
  assert.deepEqual(manager.getSnapshot().session.sync, { kind: 'syncing' });
  assert.equal(manager.getSnapshot().session.syncConsent, 'given');
  assert.equal(manager.getSnapshot().session.closetPieces, 2);
});

test('a withdrawn account shows no sheet at sign-in, and the Account screen offers it again', async () => {
  const withdrawn = { ...given, answer: 'withdrawn' };
  const { manager, calls } = setup({ records: [given, withdrawn] });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  assert.equal(manager.getSnapshot().consent.prompt, null);
  assert.equal(manager.getSnapshot().session.syncConsent, 'withdrawn');
  assert.deepEqual(calls.at(-1), ['sync', 'user-a']);
  manager.openConsent();
  assert.deepEqual(manager.getSnapshot().consent, { prompt: 'account', status: 'idle' });
  await manager.answerConsent(true);
  assert.equal(manager.getSnapshot().session.syncConsent, 'given');
  assert.deepEqual(calls.at(-1), ['sync', 'user-a']);
});

test('from the Account screen, closing or continuing unticked records nothing and changes nothing', async () => {
  const { manager, calls } = setup({ current: identity, records: [] });
  await manager.start();
  const before = calls.length;
  manager.openConsent();
  manager.closeConsent();
  assert.equal(manager.getSnapshot().consent.prompt, null);
  manager.openConsent();
  await manager.answerConsent(false);
  assert.equal(calls.length, before);
  assert.equal(manager.getSnapshot().session.syncConsent, 'none');
});

test('the Account screen never offers a consent the account already has', async () => {
  const { manager } = setup({ current: identity });
  await manager.start();
  manager.openConsent();
  assert.equal(manager.getSnapshot().consent.prompt, null);
});

test('withdrawing records it with the text version and time, then syncs without the records', async () => {
  const { manager, calls } = setup({ current: identity });
  await manager.start();
  await manager.withdrawConsent();
  assert.deepEqual(calls.at(-2), ['withdraw', answerAt]);
  assert.deepEqual(calls.at(-1), ['sync', 'user-a']);
  const session = manager.getSnapshot().session;
  assert.equal(session.syncConsent, 'withdrawn');
  assert.equal(session.closetPieces, 0);
  assert.equal(session.kind, 'signedIn');
});

test('a withdrawal that fails changes nothing and says so', async () => {
  const { manager } = setup({ current: identity, consent: { withdraw: async () => { throw new Error('offline'); } } });
  await manager.start();
  await manager.withdrawConsent();
  assert.deepEqual(manager.getSnapshot().consent, { prompt: null, status: 'failed' });
  assert.equal(manager.getSnapshot().session.syncConsent, 'given');
});

test('an unrevoked Apple deletion reaches the result sheet, which shows app-wide wherever the person is', async () => {
  const { manager } = setup({ current: identity, deletion: { deleteAccount: async () => ({ kind: 'deleted', appleUnrevoked: true }) } });
  await manager.start();
  manager.openSignIn('profile');
  manager.closeSheet();
  await manager.deleteAccount();
  assert.deepEqual(manager.getSnapshot().result, { kind: 'deleted', provider: 'apple', appleUnrevoked: true });
  assert.equal(manager.getSnapshot().sheet, 'app');
});

test('at launch, a revoked or missing Apple credential ends the session the way sign-out does', async () => {
  for (const state of ['revoked', 'notFound']) {
    const { manager, calls } = setup({ current: identity, appleUser: 'user-a', auth: { appleCredentialState: async () => state } });
    await manager.start();
    assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
    assert.deepEqual(calls, [['sync', 'user-a'], ['signOut']]);
  }
});

test('at launch, an authorized, transferred or unreadable Apple credential changes nothing', async () => {
  for (const check of [async () => 'authorized', async () => 'transferred', async () => { throw new Error('offline'); }]) {
    const { manager, calls } = setup({ current: identity, appleUser: 'user-a', auth: { appleCredentialState: check } });
    await manager.start();
    assert.equal(manager.getSnapshot().session.kind, 'signedIn');
    assert.equal(calls.some(([name]) => name === 'signOut'), false);
  }
});

test('at every foreground, a revoked or missing Apple credential ends the session the way launch does', async () => {
  for (const state of ['revoked', 'notFound']) {
    let answer = 'authorized';
    const { manager, calls } = setup({ current: identity, appleUser: 'user-a', auth: { appleCredentialState: async () => answer } });
    await manager.start();
    assert.equal(manager.getSnapshot().session.kind, 'signedIn');
    calls.length = 0;
    answer = state;
    await manager.foreground();
    assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
    // The refresh comes first; the one pass that follows uploads, then the session ends, with no restore pass before it.
    assert.deepEqual(calls, [['refresh'], ['sync', 'user-a'], ['signOut']]);
  }
});

test('at a foreground, an authorized, transferred or unreadable Apple credential keeps the session', async () => {
  for (const check of [async () => 'authorized', async () => 'transferred', async () => { throw new Error('offline'); }]) {
    const { manager, calls } = setup({ current: identity, appleUser: 'user-a', auth: { appleCredentialState: check } });
    await manager.start();
    await manager.foreground();
    assert.equal(manager.getSnapshot().session.kind, 'signedIn');
    assert.equal(calls.some(([name]) => name === 'signOut'), false);
  }
});

test('a foreground whose refresh cannot answer never asks Apple', async () => {
  let checks = 0;
  let reachable = true;
  const { manager } = setup({ current: identity, appleUser: 'user-a', auth: {
    refreshSession: async () => { if (!reachable) throw new Error('offline'); return { ...identity }; },
    appleCredentialState: async () => { checks += 1; return reachable ? 'authorized' : 'revoked'; },
  } });
  await manager.start();
  const atLaunch = checks;
  reachable = false;
  await manager.foreground();
  assert.equal(checks, atLaunch);
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
});

test('a session whose Apple credential this phone does not hold never asks Apple, whatever the account was created with', async () => {
  // Created with Apple, signed in here with Google: this phone's Apple ID may be another person's.
  for (const current of [identity, { ...identity, provider: 'google', providers: ['apple', 'google'] }]) {
    let checks = 0;
    const { manager } = setup({ current, auth: { appleCredentialState: async () => { checks += 1; return 'revoked'; } } });
    await manager.start();
    await manager.foreground();
    await manager.appleRevoked();
    assert.equal(checks, 0);
    assert.equal(manager.getSnapshot().session.kind, 'signedIn');
  }
});

test('an account created with Google that signs in with Apple here is asked about, and its end clears the mark', async () => {
  const createdWithGoogle = { ...identity, provider: 'google', providers: ['apple', 'google'] };
  let state = 'authorized';
  const { manager, apple } = setup({ auth: {
    signIn: async () => createdWithGoogle,
    refreshSession: async () => ({ ...createdWithGoogle }),
    appleCredentialState: async () => state,
  } });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  assert.equal(apple.userId, 'user-a');
  await manager.foreground();
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
  state = 'revoked';
  await manager.foreground();
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
  assert.equal(apple.userId, null);
});

test('adding Apple marks the credential for that account; a Google sign-in does not, and sign-out clears it', async () => {
  const signingIn = setup();
  signingIn.manager.openSignIn('profile');
  await signingIn.manager.signIn('google');
  assert.equal(signingIn.manager.getSnapshot().session.kind, 'signedIn');
  assert.equal(signingIn.apple.userId, null);
  const { manager, apple } = setup({ current: { ...identity, provider: 'google', providers: ['google'] } });
  await manager.start();
  assert.equal(await manager.addProvider('apple'), 'linked');
  assert.equal(apple.userId, 'user-a');
  await manager.signOut();
  assert.equal(apple.userId, null);
});

for (const end of ['signOut', 'deleteAccount']) {
  test(`a late Apple link after ${end} cannot restore the credential or change the next account's sync`, async () => {
    const link = held();
    const google = { ...identity, provider: 'google', providers: ['google'] };
    const { manager, calls, apple } = setup({ current: google, auth: {
      addProvider: () => link.promise,
      signIn: async () => ({ ...google, userId: 'user-b', email: 'b@example.com' }),
    } });
    await manager.start();
    const adding = manager.addProvider('apple');
    await manager[end]();
    await manager.signIn('google');
    link.resolve({ ...google, providers: ['google', 'apple'] });
    await adding;
    await manager.localWrite();
    assert.deepEqual(calls.at(-1), ['sync', 'user-b']);
    assert.equal(apple.userId, null);
    assert.deepEqual(manager.getSnapshot().session.providers, ['google']);
  });
}

test('an Apple link that finishes after sign-out leaves the phone signed out and unmarked', async () => {
  const link = held();
  const google = { ...identity, provider: 'google', providers: ['google'] };
  const { manager, apple } = setup({ current: google, auth: { addProvider: () => link.promise } });
  await manager.start();
  const adding = manager.addProvider('apple');
  await manager.signOut();
  link.resolve({ ...google, providers: ['google', 'apple'] });
  await adding;
  assert.equal(apple.userId, null);
  assert.equal(await manager.addProvider('apple'), 'unchanged');
});

test('a foreground refresh of the same session keeps its Apple link', async () => {
  const link = held();
  const google = { ...identity, provider: 'google', providers: ['google'] };
  const { manager, apple } = setup({ current: google, auth: { addProvider: () => link.promise } });
  await manager.start();
  const adding = manager.addProvider('apple');
  await manager.foreground();
  link.resolve({ ...google, providers: ['google', 'apple'] });
  assert.equal(await adding, 'linked');
  assert.equal(apple.userId, google.userId);
});

test('signing back into the same account leaves an earlier Apple link behind', async () => {
  const link = held();
  const google = { ...identity, provider: 'google', providers: ['google'] };
  const { manager, apple } = setup({ current: google, auth: {
    addProvider: () => link.promise, signIn: async () => google,
  } });
  await manager.start();
  const adding = manager.addProvider('apple');
  await manager.signOut();
  await manager.signIn('google');
  link.resolve({ ...google, providers: ['google', 'apple'] });
  assert.equal(await adding, 'unchanged');
  assert.equal(apple.userId, null);
});

test('a Google sign-in replaces an Apple mark left from an earlier session, so Apple is not asked', async () => {
  // The earlier Apple session ended while the app was closed; this launch found no session to forget.
  let checks = 0;
  const { manager, apple } = setup({ appleUser: 'user-a', auth: { appleCredentialState: async () => { checks += 1; return 'notFound'; } } });
  manager.openSignIn('profile');
  await manager.signIn('google');
  assert.equal(apple.userId, null);
  await manager.foreground();
  assert.equal(checks, 0);
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
});

test('a session the server ended and a deletion both clear the Apple mark', async () => {
  const ended = setup({ current: identity, appleUser: 'user-a', auth: { refreshSession: async () => null } });
  await ended.manager.start();
  await ended.manager.foreground();
  assert.equal(ended.apple.userId, null);
  const deleted = setup({ current: identity, appleUser: 'user-a' });
  await deleted.manager.start();
  await deleted.manager.deleteAccount();
  assert.equal(deleted.apple.userId, null);
});

test('Apple\'s revocation notice ends the session only when this phone holds the Apple credential of that account', async () => {
  const held = setup({ current: identity, appleUser: 'user-a' });
  await held.manager.start();
  await held.manager.appleRevoked();
  assert.deepEqual(held.manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
  const other = setup({ current: identity, appleUser: 'user-other' });
  await other.manager.start();
  await other.manager.appleRevoked();
  assert.equal(other.manager.getSnapshot().session.kind, 'signedIn');
});

test('Apple revoked during a deletion the Worker could not finish: the deletion is asked once more without a code', async () => {
  const requests = [];
  const answers = [{ kind: 'failed', code: 'unavailable' }, { kind: 'deleted', appleUnrevoked: true }];
  const { manager, calls } = setup({ current: identity, appleUser: 'user-a', deletion: {
    deleteAccount: async (request) => { requests.push(request); return answers.shift(); },
  } });
  await manager.start();
  await manager.deleteAccount();
  assert.equal(manager.getSnapshot().deletion, 'failed');

  await manager.appleRevoked();

  assert.deepEqual(requests, [{ accessToken: 'fresh', appleAuthorizationCode: 'code' }, { accessToken: 'fresh' }]);
  const snapshot = manager.getSnapshot();
  assert.deepEqual(snapshot.session, { kind: 'signedOut', notice: 'deleted' });
  assert.deepEqual(snapshot.result, { kind: 'deleted', provider: 'apple', appleUnrevoked: true });
  assert.equal(snapshot.deletion, 'idle');
  assert.equal(calls.some(([name]) => name === 'signOut'), false);
});

test('when the repeated deletion also fails, Apple\'s revocation ends the session as before', async () => {
  const { manager } = setup({ current: identity, appleUser: 'user-a', deletion: {
    deleteAccount: async () => ({ kind: 'failed', code: 'unavailable' }),
  } });
  await manager.start();
  await manager.deleteAccount();
  await manager.appleRevoked();
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
});

test('a failed Apple deletion is forgotten when the session ends, so a later revocation deletes nothing', async () => {
  const requests = [];
  const { manager } = setup({ current: identity, appleUser: 'user-a',
    deletion: { deleteAccount: async (request) => { requests.push(request); return { kind: 'failed', code: 'unavailable' }; } } });
  await manager.start();
  await manager.deleteAccount();
  await manager.signOut();
  await manager.signIn('apple');
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
  await manager.appleRevoked();
  assert.equal(requests.length, 1);
});

test('a later attempt the person cancels replaces a failed Apple deletion, so a revocation deletes nothing', async () => {
  const requests = [];
  const confirmations = [{ provider: 'apple', accessToken: 'fresh', appleAuthorizationCode: 'code' }, null];
  const { manager } = setup({ current: identity, appleUser: 'user-a',
    auth: { reauthorizeDeletion: async () => confirmations.shift() },
    deletion: { deleteAccount: async (request) => { requests.push(request); return { kind: 'failed', code: 'unavailable' }; } } });
  await manager.start();
  await manager.deleteAccount();
  await manager.deleteAccount();
  await manager.appleRevoked();
  assert.equal(requests.length, 1);
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
});

test('while a revocation finishes a deletion, the delete action waits and starts no second one', async () => {
  const requests = [];
  const second = held();
  const answers = [async () => ({ kind: 'failed', code: 'unavailable' }), () => second.promise];
  const { manager } = setup({ current: identity, appleUser: 'user-a',
    deletion: { deleteAccount: async (request) => { requests.push(request); return answers.shift()(); } } });
  await manager.start();
  await manager.deleteAccount();
  const revoked = manager.appleRevoked();
  await settle();
  assert.equal(manager.getSnapshot().deletion, 'deleting');
  await manager.deleteAccount();
  second.resolve({ kind: 'deleted', appleUnrevoked: true });
  await revoked;
  assert.equal(requests.length, 2);
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'deleted' });
});

test('a failed deletion does not follow the person into the next session', async () => {
  const { manager } = setup({ current: identity, deletion: { deleteAccount: async () => ({ kind: 'failed', code: 'unavailable' }) } });
  await manager.start();
  await manager.deleteAccount();
  await manager.signOut();
  assert.equal(manager.getSnapshot().deletion, 'idle');
});

test('a deletion that failed without an Apple code is not repeated when Apple revokes', async () => {
  const requests = [];
  const { manager } = setup({ current: identity, appleUser: 'user-a',
    auth: { reauthorizeDeletion: async () => ({ provider: 'google', accessToken: 'fresh' }) },
    deletion: { deleteAccount: async (request) => { requests.push(request); return { kind: 'failed', code: 'unavailable' }; } } });
  await manager.start();
  await manager.deleteAccount();
  await manager.appleRevoked();
  assert.equal(requests.length, 1);
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
});

test('a foreground that finds the Apple credential revoked while a pass runs ends the session after that pass', async () => {
  const gate = held();
  let passes = 0;
  const { manager, calls } = setup({ current: identity, appleUser: 'user-a', sync: { run: async (userId) => {
    passes += 1;
    calls.push(['sync', userId]);
    if (passes === 1) await gate.promise;
    return { pendingChanges: 0, closetPieces: 0, historyDays: 0, syncConsent: 'given', firstLink: null };
  } }, auth: { appleCredentialState: async () => (passes > 0 ? 'revoked' : 'authorized') } });
  const started = manager.start();
  await settle();
  const foregrounded = manager.foreground();
  await settle();
  gate.resolve();
  await started;
  await foregrounded;
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
  assert.equal(calls.filter(([name]) => name === 'signOut').length, 1);
});

test('a sign-out while a foreground waits for the refresh leaves the session signed out, ended once', async () => {
  const gate = held();
  let refreshes = 0;
  const { manager, calls } = setup({ current: identity, auth: { refreshSession: async () => {
    refreshes += 1;
    await gate.promise;
    return { ...identity };
  } } });
  await manager.start();
  calls.length = 0;
  const foregrounded = manager.foreground();
  await settle();
  assert.equal(refreshes, 1);
  await manager.signOut();
  const afterSignOut = manager.getSnapshot();
  gate.resolve();
  await foregrounded;
  assert.deepEqual(manager.getSnapshot(), afterSignOut);
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
  assert.deepEqual(calls, [['sync', 'user-a'], ['signOut']]);
});

test('a sign-out while a foreground waits for Apple leaves the session signed out, ended once, even when Apple says revoked', async () => {
  const gate = held();
  let asked = false;
  const { manager, calls } = setup({ current: identity, appleUser: 'user-a', auth: { appleCredentialState: async () => {
    if (!asked) { asked = true; return 'authorized'; }
    await gate.promise;
    return 'revoked';
  } } });
  await manager.start();
  calls.length = 0;
  const foregrounded = manager.foreground();
  await settle();
  await manager.signOut();
  const afterSignOut = manager.getSnapshot();
  gate.resolve();
  await foregrounded;
  assert.deepEqual(manager.getSnapshot(), afterSignOut);
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
  assert.deepEqual(calls, [['refresh'], ['sync', 'user-a'], ['signOut']]);
});

test('a sign-out while a foreground waits for a definitive end of the session is not repeated', async () => {
  const gate = held();
  const { manager, calls } = setup({ current: identity, auth: { refreshSession: async () => { await gate.promise; return null; } } });
  await manager.start();
  calls.length = 0;
  const foregrounded = manager.foreground();
  await settle();
  await manager.signOut();
  gate.resolve();
  await foregrounded;
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
  assert.equal(calls.filter(([name]) => name === 'signOut').length, 1);
});

const counts = (piecesAdded, historyDaysAdded, piecesReceived, historyDaysReceived) =>
  ({ piecesAdded, historyDaysAdded, piecesReceived, historyDaysReceived });

test('the result after sign-in follows the first link: welcome, restore or merge, and without consent the welcome', async () => {
  const cases = [
    ['first account with phone data', [given], { counts: counts(4, 2, 0, 0), profileFrom: 'phone' },
      { kind: 'signedIn', provider: 'apple', email: identity.email, pieces: 4, days: 2, added: 'records' }],
    ['new phone restoring', [given], { counts: counts(0, 0, 9, 5), profileFrom: 'account' },
      { kind: 'restored', pieces: 9, days: 5, profileFrom: 'account' }],
    ['second phone merging', [given], { counts: counts(3, 1, 9, 5), profileFrom: 'accountNameAndGender' },
      { kind: 'merged', counts: counts(3, 1, 9, 5), profileFrom: 'accountNameAndGender' }],
    ['sign-in without consent', [{ ...given, answer: 'withdrawn' }], { counts: counts(0, 0, 0, 0), profileFrom: 'accountNameAndGender' },
      { kind: 'signedIn', provider: 'apple', email: identity.email, pieces: 0, days: 0, added: 'profile' }],
  ];
  for (const [name, records, firstLink, expected] of cases) {
    const { manager } = setup({ records, firstLink });
    manager.openSignIn('profile');
    await manager.signIn('apple');
    assert.deepEqual(manager.getSnapshot().result, expected, name);
  }
});

test('returning to Account cannot start a second link, and a failed link can be retried', async () => {
  const pending = held();
  let attempts = 0;
  const { manager } = setup({ current: identity, auth: { addProvider: async () => {
    attempts += 1;
    if (attempts === 1) return pending.promise;
    return { ...identity, providers: ['apple', 'google'] };
  } } });
  await manager.start();
  const first = manager.addProvider('google');
  const second = manager.addProvider('google');
  assert.equal(attempts, 1);
  assert.equal(await second, 'unchanged');
  pending.reject(new Error('offline'));
  assert.equal(await first, 'failed');
  assert.equal(await manager.addProvider('google'), 'linked');
  assert.equal(attempts, 2);
});

test('adding a method another account holds reports identityTaken, a cancel changes nothing, any other failure fails', async () => {
  const { AccountProviderError } = await import('./account-session.ts');
  const outcomes = [];
  for (const error of [new AccountProviderError('identityTaken'), new AccountProviderError('cancelled'),
    new AccountProviderError('failed'), new Error('offline')]) {
    const { manager } = setup({ current: identity, auth: { addProvider: async () => { throw error; } } });
    await manager.start();
    outcomes.push(await manager.addProvider('google'));
    assert.deepEqual(manager.getSnapshot().session.providers, ['apple']);
  }
  assert.deepEqual(outcomes, ['identityTaken', 'unchanged', 'failed', 'failed']);
  const linked = setup({ current: identity });
  await linked.manager.start();
  assert.equal(await linked.manager.addProvider('google'), 'linked');
  assert.equal(await linked.manager.addProvider('google'), 'unchanged');
});

test('a deletion whose phone cleanup fails still tells the person the account was deleted and ends the session', async () => {
  const deletion = createAccountDeletionClient({
    request: async () => ({ status: 200, body: { data: { status: 'deleted' } } }),
    cleanup: async () => { throw new Error('database is locked'); },
  });
  const { manager } = setup({ current: identity, deletion });
  await manager.start();
  await manager.deleteAccount();
  const snapshot = manager.getSnapshot();
  assert.equal(snapshot.deletion, 'idle');
  assert.deepEqual(snapshot.session, { kind: 'signedOut', notice: 'deleted' });
  assert.deepEqual(snapshot.result, { kind: 'deleted', provider: 'apple', appleUnrevoked: false });
});

test('under the consent the first link runs only after a failed consent read is answered on the sheet', async () => {
  let reads = 0;
  const { manager, calls } = setup({ records: [], consent: { records: async () => {
    reads += 1;
    if (reads === 1) throw new Error('offline');
    return [];
  } } });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  assert.deepEqual(manager.getSnapshot().consent, { prompt: 'signIn', status: 'idle' });
  await manager.foreground();
  await manager.localWrite();
  assert.equal(calls.some(([name]) => name === 'sync'), false);
  await manager.answerConsent(false);
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a']]);
  assert.equal(manager.getSnapshot().result.added, 'profile');
});

test('a foreground during the consent read at sign-in runs no pass before the question', async () => {
  const read = held();
  const { manager, calls } = setup({ records: [], consent: { records: async () => read.promise } });
  manager.openSignIn('profile');
  const signingIn = manager.signIn('apple');
  await settle();
  await manager.foreground();
  read.resolve([]);
  await signingIn;
  assert.equal(calls.some(([name]) => name === 'sync'), false);
  assert.deepEqual(manager.getSnapshot().consent, { prompt: 'signIn', status: 'idle' });
});

test('a foreground while a consent is being saved from the Account screen leaves nothing stuck', async () => {
  const give = held();
  const { manager, calls } = setup({ current: identity, records: [], consent: { give: async () => give.promise } });
  await manager.start();
  manager.openConsent();
  const answering = manager.answerConsent(true);
  await manager.foreground();
  const passes = calls.filter(([name]) => name === 'sync').length;
  give.resolve();
  await answering;
  assert.deepEqual(manager.getSnapshot().consent, { prompt: null, status: 'idle' });
  // The answer was taken: the pass for the records followed it.
  assert.equal(calls.filter(([name]) => name === 'sync').length, passes + 1);
});

test('a foreground while the consent after sign-in is being saved still finishes the sign-in and later syncs run', async () => {
  const give = held();
  const { manager, calls } = setup({ records: [], consent: { give: async () => give.promise } });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  const answering = manager.answerConsent(true);
  await manager.foreground();
  give.resolve();
  await answering;
  assert.deepEqual(manager.getSnapshot().signIn, { kind: 'idle' });
  assert.equal(manager.getSnapshot().result.kind, 'signedIn');
  const before = calls.filter(([name]) => name === 'sync').length;
  manager.syncNow();
  await settle();
  assert.equal(calls.filter(([name]) => name === 'sync').length, before + 1);
});

test('a foreground while a withdrawal is saved leaves nothing stuck', async () => {
  const withdraw = held();
  const { manager, calls } = setup({ current: identity, consent: { withdraw: async () => withdraw.promise } });
  await manager.start();
  const withdrawing = manager.withdrawConsent();
  await manager.foreground();
  const passes = calls.filter(([name]) => name === 'sync').length;
  withdraw.resolve();
  await withdrawing;
  assert.deepEqual(manager.getSnapshot().consent, { prompt: null, status: 'idle' });
  assert.equal(calls.filter(([name]) => name === 'sync').length, passes + 1);
});

test('one pass at a time: requests during a pass share one pass after it', async () => {
  const first = held();
  let runs = 0;
  const { manager } = setup({ current: identity, sync: { run: async () => {
    runs += 1;
    if (runs === 1) await first.promise;
    return { pendingChanges: 0, closetPieces: 2, historyDays: 3, syncConsent: 'given', firstLink: null };
  } } });
  const starting = manager.start();
  await settle();
  const foreground = manager.foreground();
  manager.syncNow();
  const write = manager.localWrite();
  await settle();
  assert.equal(runs, 1);
  first.resolve();
  await Promise.all([starting, foreground, write]);
  assert.equal(runs, 2);
});

test('an older pass that fails never overwrites the status of the pass after it', async () => {
  const first = held();
  let runs = 0;
  const { manager } = setup({ current: identity, sync: { run: async () => {
    runs += 1;
    if (runs === 1) { await first.promise; throw new Error('offline'); }
    return { pendingChanges: 0, closetPieces: 2, historyDays: 3, syncConsent: 'given', firstLink: null };
  } } });
  const starting = manager.start();
  await settle();
  const syncing = manager.localWrite();
  first.resolve();
  await Promise.all([starting, syncing]);
  assert.deepEqual(manager.getSnapshot().session.sync, { kind: 'upToDate' });
});

test('a sign-out during a pass uploads after it, then ends the session', async () => {
  const first = held();
  let runs = 0;
  const { manager, calls } = setup({ current: identity, sync: { run: async (userId) => {
    runs += 1;
    calls.push(['sync', userId]);
    if (runs === 1) await first.promise;
    return { pendingChanges: 0, closetPieces: 2, historyDays: 3, syncConsent: 'given', firstLink: null };
  } } });
  const starting = manager.start();
  await settle();
  const signingOut = manager.signOut();
  await settle();
  assert.deepEqual(calls, [['sync', 'user-a']]);
  first.resolve();
  await Promise.all([starting, signingOut]);
  assert.deepEqual(calls, [['sync', 'user-a'], ['sync', 'user-a'], ['signOut']]);
});

test('a pass whose request never answers ends at the request deadline, so sign-out still ends the session', async () => {
  // The live client sends every account request through this deadline.
  const silentServer = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  });
  const request = fetchWithTimeout(silentServer, 30);
  const { manager, calls } = setup({ current: identity, sync: { run: async (userId) => {
    calls.push(['sync', userId]);
    await request('https://project.supabase.co/rest/v1/wardrobe_items', { method: 'POST' });
    return { pendingChanges: 0, closetPieces: 0, historyDays: 0, syncConsent: 'given', firstLink: null };
  } } });
  const starting = manager.start();
  await settle();
  const started = Date.now();
  await manager.signOut();
  await starting;
  assert.ok(Date.now() - started < 1000);
  assert.equal(manager.getSnapshot().session.kind, 'signedOut');
  assert.deepEqual(calls, [['sync', 'user-a'], ['sync', 'user-a'], ['signOut']]);
});

test('a sign-in abandoned for another attempt is signed out when that attempt is cancelled', async () => {
  const exchanges = [held(), held()];
  let attempt = 0;
  const { manager, calls } = setup({ auth: { signIn: async () => exchanges[attempt++].promise } });
  manager.openSignIn('profile');
  const first = manager.signIn('apple');
  manager.closeSheet();
  manager.openSignIn('profile');
  const second = manager.signIn('apple');
  exchanges[0].resolve(identity);
  await first;
  assert.deepEqual(calls, []);
  exchanges[1].resolve(null);
  await second;
  assert.deepEqual(calls, [['signOut']]);
  assert.equal(manager.getSnapshot().session.kind, 'signedOut');
  assert.deepEqual(manager.getSnapshot().signIn, { kind: 'cancelled' });
});

test('a sign-in abandoned for another attempt that succeeds leaves that attempt signed in', async () => {
  const exchanges = [held(), held()];
  let attempt = 0;
  const { manager, calls } = setup({ auth: { signIn: async () => exchanges[attempt++].promise } });
  manager.openSignIn('profile');
  const first = manager.signIn('apple');
  manager.closeSheet();
  manager.openSignIn('profile');
  const second = manager.signIn('apple');
  exchanges[0].resolve({ ...identity, userId: 'user-old' });
  await first;
  exchanges[1].resolve(identity);
  await second;
  assert.equal(calls.some(([name]) => name === 'signOut'), false);
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
});

test('a sign-in abandoned for an attempt already cancelled is signed out when it resolves', async () => {
  const exchanges = [held(), held()];
  let attempt = 0;
  const { manager, calls } = setup({ auth: { signIn: async () => exchanges[attempt++].promise } });
  manager.openSignIn('profile');
  const first = manager.signIn('apple');
  manager.closeSheet();
  manager.openSignIn('profile');
  const second = manager.signIn('apple');
  exchanges[1].resolve(null);
  await second;
  exchanges[0].resolve(identity);
  await first;
  assert.deepEqual(calls, [['signOut']]);
  assert.equal(manager.getSnapshot().session.kind, 'signedOut');
});

test('a failed first sync after sign-in shows a welcome that claims nothing reached the account yet', async () => {
  for (const records of [[given], []]) {
    const { manager } = setup({ records, sync: { run: async () => { throw new Error('offline'); } } });
    manager.openSignIn('profile');
    await manager.signIn('apple');
    if (records.length === 0) await manager.answerConsent(true);
    const snapshot = manager.getSnapshot();
    assert.deepEqual(snapshot.result, { kind: 'signedIn', provider: 'apple', email: identity.email, pieces: 0, days: 0, added: 'nothingYet' });
    assert.deepEqual(snapshot.session.sync, { kind: 'failed' });
  }
});

test('a sign-out whose stored session cannot be removed still ends the session', async () => {
  const { manager } = setup({ current: identity, auth: { signOut: async () => { throw new Error('database is locked'); } } });
  await manager.start();
  await manager.signOut();
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
  const revoked = setup({ current: identity, appleUser: 'user-a', auth: {
    appleCredentialState: async () => 'revoked',
    signOut: async () => { throw new Error('database is locked'); },
  } });
  await revoked.manager.start();
  assert.deepEqual(revoked.manager.getSnapshot().session, { kind: 'signedOut', notice: 'signedOut' });
});

test('closing the sheet while the consent answer is saved settles the question either way, and sync goes on', async () => {
  for (const saved of [true, false]) {
    const give = held();
    let accountAnswer = 'none';
    const { manager, calls, question } = setup({ records: [],
      consent: { give: async () => { await give.promise; accountAnswer = 'given'; } },
      sync: { run: async (userId) => {
        calls.push(['sync', userId]);
        return { pendingChanges: 0, closetPieces: 0, historyDays: 0, syncConsent: accountAnswer, firstLink: null };
      } } });
    manager.openSignIn('profile');
    await manager.signIn('apple');
    const answering = manager.answerConsent(true);
    manager.closeSheet();
    if (saved) give.resolve(); else give.reject(new Error('offline'));
    await answering;
    await settle();
    const snapshot = manager.getSnapshot();
    // A save that failed after the sheet closed takes the close as the decline it is.
    assert.deepEqual(snapshot.consent, { prompt: null, status: 'idle' }, String(saved));
    assert.equal(snapshot.sheet, 'profile');
    assert.equal(snapshot.result.added, saved ? 'records' : 'profile');
    assert.equal(snapshot.session.syncConsent, saved ? 'given' : 'none');
    assert.equal(question.open, false);
    const passes = calls.filter(([name]) => name === 'sync').length;
    assert.equal(passes, 1);
    manager.syncNow();
    await settle();
    assert.equal(calls.filter(([name]) => name === 'sync').length, passes + 1);
  }
});

test('a pass with no access token yet waits for the token refresh instead of failing without one', async () => {
  // Offline, the foreground refresh failed and the auth client keeps that failure for a while, so
  // right after the connection returns it holds no access token (ADR 0041 section 4).
  let token = true;
  const { manager, calls } = setup({ current: identity, auth: { hasAccessToken: async () => token } });
  await manager.start();
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a']]);
  manager.setOnline(false);
  token = false;
  manager.setOnline(true);
  await settle();
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a']]);
  assert.deepEqual(manager.getSnapshot().session.sync, { kind: 'upToDate' });
  token = true;
  manager.tokenRefreshed();
  await settle();
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a'], ['sync', 'user-a']]);
  assert.deepEqual(manager.getSnapshot().session.sync, { kind: 'upToDate' });
  // A refresh with no pass waiting runs nothing.
  manager.tokenRefreshed();
  await settle();
  assert.equal(calls.filter(([name]) => name === 'sync').length, 2);
});

test('"Sync now" with no access token shows the failure, and the token refresh still runs it', async () => {
  let token = true;
  const { manager, calls } = setup({ current: identity, auth: { hasAccessToken: async () => token } });
  await manager.start();
  token = false;
  manager.syncNow();
  await settle();
  assert.equal(calls.filter(([name]) => name === 'sync').length, 1);
  assert.deepEqual(manager.getSnapshot().session.sync, { kind: 'failed' });
  token = true;
  manager.tokenRefreshed();
  await settle();
  assert.equal(calls.filter(([name]) => name === 'sync').length, 2);
  assert.deepEqual(manager.getSnapshot().session.sync, { kind: 'upToDate' });
});

test('a pass waiting for a token is forgotten when the session ends, so a later refresh runs nothing', async () => {
  let token = true;
  let hold = null;
  const { manager, calls } = setup({ current: identity, auth: { hasAccessToken: async () => token }, sync: { run: async (userId) => {
    calls.push(['sync', userId]);
    await hold?.promise;
    return { pendingChanges: 0, closetPieces: 2, historyDays: 3, syncConsent: 'given', firstLink: null };
  } } });
  await manager.start();
  token = false;
  await manager.localWrite();
  await manager.signOut();
  assert.equal(manager.getSnapshot().session.kind, 'signedOut');
  token = true;
  manager.tokenRefreshed();
  await settle();
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a']]);
  // Nor for the next session: a refresh during its first pass queues no pass of the ended one.
  hold = held();
  const signingIn = manager.signIn('apple');
  await settle();
  manager.tokenRefreshed();
  hold.resolve();
  await signingIn;
  await settle();
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a'], ['sync', 'user-a']]);
});

test('"Sync now" shows it is syncing while a due token refresh is awaited', async () => {
  let token = null;
  const { manager } = setup({ current: identity, auth: { hasAccessToken: async () => (token ? token.promise : true) } });
  await manager.start();
  token = held();
  manager.syncNow();
  await settle();
  assert.deepEqual(manager.getSnapshot().session.sync, { kind: 'syncing' });
  token.resolve(true);
  await settle();
  assert.deepEqual(manager.getSnapshot().session.sync, { kind: 'upToDate' });
});

test('a token refresh that lands during the token read or the foreground refresh adds no pass', async () => {
  let token = false;
  let manager;
  const setupResult = setup({ current: identity, auth: {
    hasAccessToken: async () => {
      // The refresh this read brings about announces itself before the read answers.
      if (token) manager.tokenRefreshed();
      return token;
    },
    refreshSession: async () => {
      if (token) manager.tokenRefreshed();
      return { ...identity };
    },
  } });
  manager = setupResult.manager;
  const passes = () => setupResult.calls.filter(([name]) => name === 'sync').length;
  await manager.start();
  assert.equal(passes(), 0);
  token = true;
  await manager.localWrite();
  await settle();
  assert.equal(passes(), 1);
  token = false;
  await manager.localWrite();
  token = true;
  await manager.foreground();
  await settle();
  assert.equal(passes(), 2);
});

test('a deletion that starts while a pass reads its token keeps that pass from running', async () => {
  const token = held();
  let reads = 0;
  const { manager, calls } = setup({ current: identity, auth: { hasAccessToken: async () => (++reads === 1 ? true : token.promise) } });
  await manager.start();
  const writing = manager.localWrite();
  await settle();
  const deleting = manager.deleteAccount();
  await settle();
  token.resolve(true);
  await Promise.all([writing, deleting]);
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a']]);
  assert.equal(manager.getSnapshot().session.kind, 'signedOut');
});

test('a launch offline shows the session without a pass, and coming back online runs one', async () => {
  const { manager, calls } = setup({ current: identity });
  manager.setOnline(false);
  await manager.start();
  assert.equal(calls.some(([name]) => name === 'sync'), false);
  manager.setOnline(true);
  await settle();
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a']]);
  assert.deepEqual(manager.getSnapshot().session.sync, { kind: 'upToDate' });
  // Online again while already online, or signed out, runs nothing.
  manager.setOnline(true);
  await settle();
  assert.equal(calls.filter(([name]) => name === 'sync').length, 1);
  const signedOut = setup();
  signedOut.manager.setOnline(false);
  signedOut.manager.setOnline(true);
  await settle();
  assert.deepEqual(signedOut.calls, []);
});

test('a session the server ended while the consent question is open closes the question with it', async () => {
  const { manager, question } = setup({ records: [], auth: { refreshSession: async () => null } });
  manager.openSignIn('profile');
  await manager.signIn('apple');
  assert.deepEqual(manager.getSnapshot().consent, { prompt: 'signIn', status: 'idle' });
  await manager.foreground();
  const snapshot = manager.getSnapshot();
  assert.deepEqual(snapshot.session, { kind: 'signedOut', notice: 'signedOut' });
  assert.deepEqual(snapshot.consent, { prompt: null, status: 'idle' });
  assert.equal(snapshot.sheet, null);
  assert.equal(question.open, false);
});

test('a second tap while a sign-in runs starts no second provider flow and keeps the first sign-in', async () => {
  const exchange = held();
  let flows = 0;
  const { manager, calls } = setup({ auth: { signIn: async () => { flows += 1; return exchange.promise; } } });
  manager.openSignIn('profile');
  const first = manager.signIn('apple');
  const second = manager.signIn('google');
  exchange.resolve(identity);
  await Promise.all([first, second]);
  assert.equal(flows, 1);
  assert.equal(calls.some(([name]) => name === 'signOut'), false);
  assert.equal(manager.getSnapshot().session.kind, 'signedIn');
  assert.equal(manager.getSnapshot().result.kind, 'signedIn');
});

test('a deletion waits for the running pass before the reset, and no pass starts while it runs', async () => {
  const gate = held();
  let passes = 0;
  const { manager, calls } = setup({ current: identity, sync: { run: async (userId) => {
    passes += 1;
    calls.push(['sync', userId]);
    if (passes === 1) await gate.promise;
    return { pendingChanges: 0, closetPieces: 0, historyDays: 0, syncConsent: 'given', firstLink: null };
  } } });
  const starting = manager.start();
  await settle();
  const deleting = manager.deleteAccount();
  await settle();
  // The re-authorization sheet made the app inactive, then active again.
  const asked = [manager.foreground(), manager.localWrite()];
  manager.syncNow();
  await settle();
  assert.equal(calls.some(([name]) => name === 'delete'), false);
  gate.resolve();
  await Promise.all([starting, deleting, ...asked]);
  assert.deepEqual(calls.filter(([name]) => name === 'sync' || name === 'delete').map(([name]) => name), ['sync', 'delete']);
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'deleted' });
});

test('a sign-out the Apple revocation starts during a deletion waits for it and leaves the reset alone', async () => {
  const reauthorized = held();
  const { manager, calls } = setup({ current: identity, appleUser: 'user-a', auth: { reauthorizeDeletion: async () => reauthorized.promise } });
  await manager.start();
  calls.length = 0;
  const deleting = manager.deleteAccount();
  const revoking = manager.appleRevoked();
  await settle();
  assert.deepEqual(calls, []);
  reauthorized.resolve({ provider: 'apple', accessToken: 'fresh', appleAuthorizationCode: 'code' });
  await Promise.all([deleting, revoking]);
  assert.deepEqual(calls.map(([name]) => name), ['delete']);
  assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: 'deleted' });
});

test('a session the server ends during a deletion waits for it, and ends only when the deletion failed', async () => {
  for (const outcome of ['deleted', 'failed']) {
    const reauthorized = held();
    const { manager, calls } = setup({
      current: identity,
      auth: { refreshSession: async () => null, reauthorizeDeletion: async () => reauthorized.promise },
      deletion: { deleteAccount: async () => (outcome === 'deleted' ? { kind: 'deleted', appleUnrevoked: false } : { kind: 'failed', code: 'unavailable' }) },
    });
    await manager.start();
    calls.length = 0;
    const deleting = manager.deleteAccount();
    // The re-authorization sheet made the app inactive, then active again.
    const foreground = manager.foreground();
    await settle();
    assert.equal(manager.getSnapshot().session.kind, 'signedIn', outcome);
    assert.deepEqual(calls, [], outcome);
    reauthorized.resolve({ provider: 'apple', accessToken: 'fresh', appleAuthorizationCode: 'code' });
    await Promise.all([deleting, foreground]);
    assert.deepEqual(manager.getSnapshot().session, { kind: 'signedOut', notice: outcome === 'deleted' ? 'deleted' : 'signedOut' }, outcome);
    assert.equal(calls.some(([name]) => name === 'signOut'), outcome === 'failed', outcome);
  }
});

test('the deletion result names the provider that confirmed it, not the one the account was created with', async () => {
  const googleCreated = { ...identity, provider: 'google', providers: ['apple', 'google'] };
  const { manager, calls } = setup({
    current: googleCreated,
    auth: { reauthorizeDeletion: async () => ({ provider: 'apple', accessToken: 'fresh', appleAuthorizationCode: 'code' }) },
  });
  await manager.start();
  await manager.deleteAccount();
  assert.deepEqual(manager.getSnapshot().result, { kind: 'deleted', provider: 'apple', appleUnrevoked: false });
  assert.deepEqual(calls.find(([name]) => name === 'delete'), ['delete', { accessToken: 'fresh', appleAuthorizationCode: 'code' }]);
});

test('deletion tells the auth port whether this phone holds the account\'s Apple credential', async () => {
  for (const [appleUser, expected] of [['user-a', true], ['user-b', false], [null, false]]) {
    const asked = [];
    const { manager } = setup({ current: identity, appleUser, auth: { reauthorizeDeletion: async (holds) => { asked.push(holds); return null; } } });
    await manager.start();
    await manager.deleteAccount();
    assert.deepEqual(asked, [expected], String(appleUser));
  }
});

test('until a pass completes on this phone the session names no last sync, and a failed pass names none either', async () => {
  const gate = held();
  let fail = false;
  const { manager } = setup({ current: identity, sync: { run: async () => {
    await gate.promise;
    if (fail) throw new Error('offline');
    return { pendingChanges: 0, closetPieces: 0, historyDays: 0, syncConsent: 'given', firstLink: null };
  } } });
  fail = true;
  const starting = manager.start();
  await settle();
  assert.equal(manager.getSnapshot().session.lastSyncedAt, null);
  gate.resolve();
  await starting;
  assert.equal(manager.getSnapshot().session.sync.kind, 'failed');
  assert.equal(manager.getSnapshot().session.lastSyncedAt, null);
  fail = false;
  await manager.foreground();
  assert.equal(manager.getSnapshot().session.lastSyncedAt, '2026-10-03T01:00:00.000Z');
});

test('a failed pass shows how many rows wait, not the count of the last good pass', async () => {
  const { manager, phone } = setup({ current: identity, sync: { run: async () => { throw new Error('offline'); } } });
  phone.waiting = 3;
  await manager.start();
  const { session } = manager.getSnapshot();
  assert.equal(session.sync.kind, 'failed');
  assert.equal(session.pendingChanges, 3);
});

test('"Sync now" with no access token shows the failure with the rows that wait', async () => {
  const { manager, phone } = setup({ current: identity, auth: { hasAccessToken: async () => false } });
  phone.waiting = 2;
  await manager.start();
  manager.syncNow();
  await settle();
  const { session } = manager.getSnapshot();
  assert.equal(session.sync.kind, 'failed');
  assert.equal(session.pendingChanges, 2);
});

test('a local write while offline updates the count of rows that wait', async () => {
  const { manager, calls, phone } = setup({ current: identity });
  await manager.start();
  assert.equal(manager.getSnapshot().session.pendingChanges, 0);
  manager.setOnline(false);
  phone.waiting = 2;
  await manager.localWrite();
  assert.equal(manager.getSnapshot().session.pendingChanges, 2);
  phone.waiting = 5;
  await manager.localWrite();
  assert.equal(manager.getSnapshot().session.pendingChanges, 5);
  assert.deepEqual(calls.filter(([name]) => name === 'sync'), [['sync', 'user-a']]);
});
