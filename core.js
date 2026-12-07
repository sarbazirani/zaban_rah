export const DAY = 86400000;
export function schedule(old = {}, grade, now = Date.now()) {
  const streak = grade === 'again' ? 0 : (old.streak || 0) + 1;
  let interval = grade === 'again' ? 10 / 1440 : grade === 'almost' ? 1 : Math.max(1, Math.min(180, (old.interval || 0.5) * 2.2));
  if (grade === 'known' && !old.seen) interval = 3;
  return { ...old, seen: true, last: now, due: now + interval * DAY, interval, streak,
    reviews: (old.reviews || 0) + 1, right: (old.right || 0) + (grade === 'known' ? 1 : 0),
    wrong: (old.wrong || 0) + (grade === 'again' ? 1 : 0), updatedAt: now };
}
export function eligible(question, progress, mode = 'learned', now = Date.now()) {
  if (question.type === 'reading' || !question.dependencies?.length) return false;
  if (!question.dependencies.every(id => progress[id]?.seen)) return false;
  if (mode === 'weak') return question.dependencies.some(id => (progress[id]?.wrong || 0) > (progress[id]?.right || 0) || progress[id]?.hard);
  if (mode === 'due') return question.dependencies.some(id => (progress[id]?.due || Infinity) <= now);
  return true;
}
export function accuracy(attempts) {
  return attempts.length ? Math.round(100 * attempts.filter(attempt => attempt.correct).length / attempts.length) : null;
}
export function dayKey(time) {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
