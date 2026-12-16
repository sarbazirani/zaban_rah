export const DAY = 86400000;
export function isHighPriority(card) { return Number(card.frequency) >= 5; }
export function schedule(old = {}, grade, now = Date.now()) {
  if (grade === 'retire') return { ...old, seen:true, retired:true, lastGrade:'retire', last:now, due:0, updatedAt:now };
  const streak = grade === 'again' ? 0 : (old.streak || 0) + 1;
  let interval = grade === 'again' ? 10 / 1440 : grade === 'almost' ? 1 : Math.max(1, Math.min(180, (old.interval || 0.5) * 2.2));
  if (grade === 'known' && !old.seen) interval = 3;
  return { ...old, seen: true, retired:false, lastGrade:grade, last: now, due: now + interval * DAY, interval, streak,
    reviews: (old.reviews || 0) + 1, right: (old.right || 0) + (grade === 'known' ? 1 : 0),
    wrong: (old.wrong || 0) + (grade === 'again' ? 1 : 0), updatedAt: now };
}
export function eligible(question, progress, mode = 'learned', now = Date.now()) {
  if (question.type === 'reading' || !question.dependencies?.length) return false;
  if (!question.dependencies.every(id => progress[id]?.seen)) return false;
  if (question.type === 'vocab' && question.dependencies.some(id => progress[id]?.retired || progress[id]?.lastGrade === 'known')) return false;
  if (mode === 'weak') return question.dependencies.some(id => (progress[id]?.wrong || 0) > (progress[id]?.right || 0) || progress[id]?.hard);
  if (mode === 'due') return question.dependencies.some(id => (progress[id]?.due || Infinity) <= now);
  return true;
}
export function selectedProgress(records, cards, legacyIdMap) {
  const valid = new Set(cards.map(card => card.id));
  const result = new Map(), removed = [];
  for (const record of records) {
    const target = Object.hasOwn(legacyIdMap, record.id) ? legacyIdMap[record.id] : record.id;
    if (record.id.startsWith('v-') && (!target || !valid.has(target))) { removed.push(record); continue; }
    const updated = {...record, id:target};
    const previous = result.get(target);
    if (!previous || Number(updated.updatedAt || 0) > Number(previous.updatedAt || 0)) result.set(target, updated);
  }
  return {records:[...result.values()], removed};
}
export function studyCards(cards, progress, mode='learned', now=Date.now()) {
  return cards.filter(card => {
    const state=progress[card.id];
    if (!state?.seen || state.retired || state.lastGrade==='known') return false;
    if (mode==='weak') return state.hard || state.lastGrade==='again' || (state.wrong||0)>(state.right||0);
    if (mode==='due') return state.due <= now;
    return true;
  });
}
export function accuracy(attempts) {
  return attempts.length ? Math.round(100 * attempts.filter(attempt => attempt.correct).length / attempts.length) : null;
}
export function dayKey(time) {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
